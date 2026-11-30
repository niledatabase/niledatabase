import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { checkRateLimit } from '@vercel/firewall';
import { NextRequest } from 'next/server';
import { Logger } from '../utils';

const { info, error } = Logger('/api/feedback');

export const FEEDBACK_RATE_LIMIT_ID = 'feedback-submit';

const TOKEN_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const MAX_CLOCK_SKEW_MS = 5 * 1000;
const MAX_USED_NONCES = 2000;

const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const RATE_LIMIT_WINDOW_SECONDS = Math.ceil(RATE_LIMIT_WINDOW_MS / 1000);
const MEMORY_LIMITS = {
  ip: 5,
  email: 3,
  token: 30,
} as const;
const MAX_RATE_LIMIT_BUCKETS = 2000;

const DUPLICATE_WINDOW_MS = 30 * 60 * 1000; // 30 minutes
const MAX_MESSAGE_HASHES = 1000;

const usedNonces = new Map<string, number>();
const memoryBuckets = new Map<string, number[]>();
const recentMessageHashes = new Map<string, number>();
let warnedMissingFirewallRule = false;

type RateLimitScope = keyof typeof MEMORY_LIMITS;

export type RateLimitCheckResult = {
  rateLimited: boolean;
  retryAfterSeconds: number;
  source: 'vercel-firewall' | 'memory-fallback';
};

export type OriginCheckResult = {
  allowed: boolean;
  hasOrigin: boolean;
  reason?: string;
};

export type TokenVerificationResult =
  | { ok: true; elapsedMs: number; nonce: string }
  | { ok: false; reason: 'missing' | 'invalid' | 'expired' | 'replayed' };

function pruneExpiredEntries(
  map: Map<string, number>,
  ttlMs: number,
  maxSize: number,
  now: number,
) {
  for (const [key, timestamp] of map.entries()) {
    if (now - timestamp > ttlMs) {
      map.delete(key);
    }
  }
  while (map.size >= maxSize) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    map.delete(oldestKey);
  }
}

function getTokenSecret(): string | null {
  const raw =
    process.env.FEEDBACK_TOKEN_SECRET ||
    process.env.CONTACT_US ||
    process.env.JWT_SECRET_KEY ||
    (process.env.NODE_ENV !== 'production'
      ? 'local-dev-feedback-token-secret'
      : '');
  return raw || null;
}

function signTokenPayload(payload: string, secret: string): string {
  return createHmac('sha256', `nile-feedback-token:v1:${secret}`)
    .update(payload)
    .digest('base64url');
}

export function issueFormToken(now = Date.now()): string | null {
  const secret = getTokenSecret();
  if (!secret) {
    return null;
  }
  const nonce = randomBytes(12).toString('hex');
  const payload = `${now}.${nonce}`;
  const signature = signTokenPayload(payload, secret);
  return `${payload}.${signature}`;
}

export function verifyFormToken(
  token: string,
  now = Date.now(),
): TokenVerificationResult {
  if (!token) {
    return { ok: false, reason: 'missing' };
  }

  const secret = getTokenSecret();
  if (!secret) {
    return { ok: false, reason: 'invalid' };
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    return { ok: false, reason: 'invalid' };
  }

  const [issuedAtRaw, nonce, signature] = parts;
  if (
    !/^\d{10,16}$/.test(issuedAtRaw) ||
    !/^[a-f0-9]{24}$/.test(nonce) ||
    !signature
  ) {
    return { ok: false, reason: 'invalid' };
  }

  const expectedSignature = signTokenPayload(`${issuedAtRaw}.${nonce}`, secret);
  const encoder = new TextEncoder();
  const sigBuf = encoder.encode(signature);
  const expectedBuf = encoder.encode(expectedSignature);
  if (
    sigBuf.length !== expectedBuf.length ||
    !timingSafeEqual(sigBuf, expectedBuf)
  ) {
    return { ok: false, reason: 'invalid' };
  }

  const issuedAt = Number(issuedAtRaw);
  const elapsedMs = now - issuedAt;
  if (!Number.isFinite(issuedAt) || elapsedMs < -MAX_CLOCK_SKEW_MS) {
    return { ok: false, reason: 'invalid' };
  }

  if (elapsedMs > TOKEN_TTL_MS) {
    return { ok: false, reason: 'expired' };
  }

  const usedAt = usedNonces.get(nonce);
  if (usedAt !== undefined && now - usedAt <= TOKEN_TTL_MS) {
    return { ok: false, reason: 'replayed' };
  }

  return { ok: true, elapsedMs: Math.max(0, elapsedMs), nonce };
}

export function markTokenUsed(nonce: string, now = Date.now()) {
  pruneExpiredEntries(usedNonces, TOKEN_TTL_MS, MAX_USED_NONCES, now);
  usedNonces.set(nonce, now);
}

export function getClientIp(req: Pick<NextRequest, 'headers'>): string {
  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp) {
    return realIp.slice(0, 128);
  }
  const vercelForwarded = req.headers
    .get('x-vercel-forwarded-for')
    ?.split(',')[0]
    ?.trim();
  if (vercelForwarded) {
    return vercelForwarded.slice(0, 128);
  }
  const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (forwarded) {
    return forwarded.slice(0, 128);
  }
  return 'unknown';
}

export function checkOrigin(
  req: Pick<NextRequest, 'headers'>,
): OriginCheckResult {
  const secFetchSite = req.headers.get('sec-fetch-site')?.toLowerCase();
  const origin = req.headers.get('origin');
  const referer = req.headers.get('referer');

  if (secFetchSite === 'cross-site') {
    return {
      allowed: false,
      hasOrigin: Boolean(origin),
      reason: 'cross_site_fetch',
    };
  }

  const expectedHost = (
    req.headers.get('x-forwarded-host') ||
    req.headers.get('host') ||
    ''
  )
    .split(',')[0]
    .trim()
    .toLowerCase();

  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (expectedHost && originHost !== expectedHost) {
        return {
          allowed: false,
          hasOrigin: true,
          reason: 'origin_mismatch',
        };
      }
      return { allowed: true, hasOrigin: true };
    } catch {
      return { allowed: false, hasOrigin: true, reason: 'invalid_origin' };
    }
  }

  if (referer) {
    try {
      const refererHost = new URL(referer).host.toLowerCase();
      if (expectedHost && refererHost !== expectedHost) {
        return {
          allowed: false,
          hasOrigin: false,
          reason: 'referer_mismatch',
        };
      }
      return { allowed: true, hasOrigin: true };
    } catch {
      return { allowed: false, hasOrigin: false, reason: 'invalid_referer' };
    }
  }

  return { allowed: true, hasOrigin: false };
}

export function checkMemoryRateLimit(
  scope: RateLimitScope,
  identifier: string,
  now = Date.now(),
): RateLimitCheckResult {
  const key = `${scope}:${identifier}`;
  const limit = MEMORY_LIMITS[scope];
  const cutoff = now - RATE_LIMIT_WINDOW_MS;

  const existing = memoryBuckets.get(key) ?? [];
  const active = existing.filter((ts) => ts > cutoff);

  if (active.length >= limit) {
    memoryBuckets.set(key, active);
    const oldestInWindow = active[0];
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldestInWindow + RATE_LIMIT_WINDOW_MS - now) / 1000),
    );
    return {
      rateLimited: true,
      retryAfterSeconds,
      source: 'memory-fallback',
    };
  }

  if (memoryBuckets.size >= MAX_RATE_LIMIT_BUCKETS && !memoryBuckets.has(key)) {
    for (const [bucketKey, timestamps] of memoryBuckets.entries()) {
      const recent = timestamps.filter((ts) => ts > cutoff);
      if (recent.length === 0) {
        memoryBuckets.delete(bucketKey);
      } else {
        memoryBuckets.set(bucketKey, recent);
      }
    }
    if (memoryBuckets.size >= MAX_RATE_LIMIT_BUCKETS) {
      const oldestKey = memoryBuckets.keys().next().value;
      if (oldestKey !== undefined) {
        memoryBuckets.delete(oldestKey);
      }
    }
  }

  active.push(now);
  memoryBuckets.set(key, active);

  return {
    rateLimited: false,
    retryAfterSeconds: 0,
    source: 'memory-fallback',
  };
}

export async function checkFeedbackRateLimit(
  req: NextRequest,
  scope: 'ip' | 'email',
  identifier: string,
): Promise<RateLimitCheckResult> {
  const shouldUseVercelFirewall =
    process.env.VERCEL === '1' && process.env.NODE_ENV === 'production';

  if (shouldUseVercelFirewall) {
    try {
      const result = await checkRateLimit(FEEDBACK_RATE_LIMIT_ID, {
        request: req,
        rateLimitKey: `${scope}:${identifier}`,
        timeout: 3000,
      });

      if (result.rateLimited) {
        return {
          rateLimited: true,
          retryAfterSeconds: RATE_LIMIT_WINDOW_SECONDS,
          source: 'vercel-firewall',
        };
      }

      if (!result.error) {
        return {
          rateLimited: false,
          retryAfterSeconds: 0,
          source: 'vercel-firewall',
        };
      }

      if (result.error === 'not-found' && !warnedMissingFirewallRule) {
        warnedMissingFirewallRule = true;
        info(
          `Vercel Firewall rate-limit rule "${FEEDBACK_RATE_LIMIT_ID}" is not configured yet; using in-memory fallback.`,
        );
      }
    } catch (e) {
      error(
        'Vercel Firewall rate limit check failed; falling back to memory limiter:',
        e instanceof Error ? e.message : String(e),
      );
    }
  }

  return checkMemoryRateLimit(scope, identifier);
}

function hashMessage(message: string): string {
  const normalized = message
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return createHash('sha256').update(normalized).digest('hex');
}

export function isDuplicateMessage(message: string, now = Date.now()): boolean {
  const hash = hashMessage(message);
  const seenAt = recentMessageHashes.get(hash);
  if (seenAt === undefined) {
    return false;
  }
  if (now - seenAt > DUPLICATE_WINDOW_MS) {
    recentMessageHashes.delete(hash);
    return false;
  }
  return true;
}

export function recordMessageHash(message: string, now = Date.now()) {
  pruneExpiredEntries(
    recentMessageHashes,
    DUPLICATE_WINDOW_MS,
    MAX_MESSAGE_HASHES,
    now,
  );
  recentMessageHashes.set(hashMessage(message), now);
}

export function resetProtectionStateForTests() {
  usedNonces.clear();
  memoryBuckets.clear();
  recentMessageHashes.clear();
  warnedMissingFirewallRule = false;
}
