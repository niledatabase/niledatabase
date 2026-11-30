import { NextRequest, NextResponse } from 'next/server';
import { Logger } from '../utils';
import {
  checkFeedbackRateLimit,
  checkMemoryRateLimit,
  checkOrigin,
  getClientIp,
  isDuplicateMessage,
  issueFormToken,
  markTokenUsed,
  recordMessageHash,
  verifyFormToken,
} from './protection';
import { evaluateSpam, validateFeedbackInput } from './spam';

const { info, error } = Logger('/api/feedback');

const MAX_BODY_BYTES = 16 * 1024;

function getEmailDomain(email: string): string {
  const atIndex = email.lastIndexOf('@');
  return atIndex === -1 ? 'unknown' : email.slice(atIndex + 1).toLowerCase();
}

export async function GET(req: NextRequest) {
  const originCheck = checkOrigin(req);
  if (!originCheck.allowed) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const clientIp = getClientIp(req);
  const tokenLimit = checkMemoryRateLimit('token', clientIp);
  if (tokenLimit.rateLimited) {
    return NextResponse.json(
      { error: 'Too many requests. Please try again later.' },
      {
        status: 429,
        headers: {
          'Retry-After': String(tokenLimit.retryAfterSeconds),
          'Cache-Control': 'no-store',
        },
      },
    );
  }

  const token = issueFormToken();
  if (!token) {
    return NextResponse.json({ error: 'Missing env vars' }, { status: 500 });
  }

  return NextResponse.json(
    { token },
    {
      status: 200,
      headers: {
        'Cache-Control': 'no-store',
      },
    },
  );
}

export async function POST(req: NextRequest) {
  const originCheck = checkOrigin(req);
  if (!originCheck.allowed) {
    info('Rejected request due to origin check', {
      reason: originCheck.reason,
    });
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const clientIp = getClientIp(req);
  const ipLimit = await checkFeedbackRateLimit(req, 'ip', clientIp);
  if (ipLimit.rateLimited) {
    info('Rate limited feedback request by IP', { source: ipLimit.source });
    return NextResponse.json(
      { error: 'Too many requests. Please try again later.' },
      {
        status: 429,
        headers: { 'Retry-After': String(ipLimit.retryAfterSeconds) },
      },
    );
  }

  const contentLength = Number(req.headers.get('content-length') ?? '0');
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return NextResponse.json(
      { error: 'Request payload is too large.' },
      { status: 413 },
    );
  }

  let rawText: string;
  try {
    rawText = await req.text();
  } catch {
    return NextResponse.json(
      { error: 'Invalid request body.' },
      { status: 400 },
    );
  }

  if (Buffer.byteLength(rawText, 'utf8') > MAX_BODY_BYTES) {
    return NextResponse.json(
      { error: 'Request payload is too large.' },
      { status: 413 },
    );
  }

  let body: unknown;
  try {
    body = JSON.parse(rawText);
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON payload.' },
      { status: 400 },
    );
  }

  if (body && typeof body === 'object' && !Array.isArray(body)) {
    const honeypot = (body as Record<string, unknown>).companyUrl;
    if (typeof honeypot === 'string' && honeypot.trim().length > 0) {
      info('Dropped feedback submission', { reasons: ['honeypot_filled'] });
      return NextResponse.json(null, { status: 200 });
    }
  }

  const rawToken =
    body &&
    typeof body === 'object' &&
    !Array.isArray(body) &&
    typeof (body as Record<string, unknown>).token === 'string'
      ? ((body as Record<string, unknown>).token as string).trim()
      : '';

  const tokenResult = verifyFormToken(rawToken);
  if (!tokenResult.ok) {
    if (tokenResult.reason === 'replayed') {
      info('Dropped replayed feedback submission');
      return NextResponse.json(null, { status: 200 });
    }
    if (tokenResult.reason === 'expired') {
      return NextResponse.json(
        {
          error: 'Your form session expired. Please click Send Message again.',
          code: 'TOKEN_EXPIRED',
        },
        { status: 400 },
      );
    }
    return NextResponse.json(
      {
        error: 'Invalid form session. Please refresh the page and try again.',
        code: 'INVALID_TOKEN',
      },
      { status: 400 },
    );
  }

  const validation = validateFeedbackInput(body);
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  const { email, normalizedEmail, message, honeypot } = validation.data;

  const emailLimit = await checkFeedbackRateLimit(
    req,
    'email',
    normalizedEmail,
  );
  if (emailLimit.rateLimited) {
    info('Rate limited feedback request by email', {
      source: emailLimit.source,
      emailDomain: getEmailDomain(normalizedEmail),
    });
    return NextResponse.json(
      { error: 'Too many requests. Please try again later.' },
      {
        status: 429,
        headers: { 'Retry-After': String(emailLimit.retryAfterSeconds) },
      },
    );
  }

  const duplicate = isDuplicateMessage(message);
  const spam = evaluateSpam({
    email,
    message,
    honeypot,
    elapsedMs: tokenResult.elapsedMs,
    hasOriginHeader:
      process.env.NODE_ENV === 'production' ? originCheck.hasOrigin : true,
    isDuplicateContent: duplicate,
  });

  if (spam.isSpam) {
    markTokenUsed(tokenResult.nonce);
    recordMessageHash(message);
    info('Dropped suspected spam feedback', {
      score: spam.score,
      reasons: spam.reasons,
      emailDomain: getEmailDomain(normalizedEmail),
    });
    return NextResponse.json(null, { status: 200 });
  }

  if (!process.env.CONTACT_US) {
    return NextResponse.json({ error: 'Missing env vars' }, { status: 500 });
  }

  const blocks = [
    {
      type: 'header',
      text: {
        type: 'plain_text',
        text: 'Website Contact Form',
      },
    },
    {
      accessory: {
        type: 'image',
        image_url:
          'https://cdn.vox-cdn.com/thumbor/E_teMuAIOQycEi3ZAnHR4xd77hg=/0x0:2202x1228/920x613/filters:focal(925x438:1277x790):format(webp)/cdn.vox-cdn.com/uploads/chorus_image/image/59025985/Screen_Shot_2017_08_29_at_4.27.44_PM.0.png',
        alt_text: 'take my money',
      },
      type: 'section',
      fields: [
        {
          type: 'mrkdwn',
          text: '*email*',
        },
        {
          type: 'plain_text',
          text: email,
        },
      ],
    },
    {
      type: 'section',
      fields: [
        {
          type: 'mrkdwn',
          text: '*message*',
        },
        {
          type: 'plain_text',
          text: message,
        },
      ],
    },
  ];

  let resp: Response;
  try {
    resp = await fetch(process.env.CONTACT_US, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ blocks }),
    });
  } catch (e) {
    error(e instanceof Error ? e.message : String(e));
    return NextResponse.json(
      { error: 'Unable to send message. Please try again later.' },
      { status: 502 },
    );
  }

  if (!resp.ok) {
    error('Slack webhook returned non-OK status:', resp.status);
    return NextResponse.json(
      { error: 'Unable to send message. Please try again later.' },
      { status: 502 },
    );
  }

  markTokenUsed(tokenResult.nonce);
  recordMessageHash(message);

  return NextResponse.json(null, { status: 200 });
}
