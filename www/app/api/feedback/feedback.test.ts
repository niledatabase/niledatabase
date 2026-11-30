import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { NextRequest } from 'next/server';
import {
  checkMemoryRateLimit,
  checkOrigin,
  getClientIp,
  isDuplicateMessage,
  issueFormToken,
  markTokenUsed,
  recordMessageHash,
  resetProtectionStateForTests,
  verifyFormToken,
} from './protection';
import { GET, POST } from './route';
import {
  evaluateSpam,
  isDisposableEmailDomain,
  isValidEmail,
  MAX_MESSAGE_LENGTH,
  MIN_FORM_FILL_MS,
  validateFeedbackInput,
} from './spam';

describe('validateFeedbackInput & isValidEmail', () => {
  it('accepts valid emails including plus aliases and subdomains', () => {
    assert.equal(isValidEmail('alice@acme.io'), true);
    assert.equal(isValidEmail('joe+nile@gmail.com'), true);
    assert.equal(isValidEmail('eng.lead@us-east.corp.example.co.uk'), true);
  });

  it('rejects malformed emails', () => {
    assert.equal(isValidEmail(''), false);
    assert.equal(isValidEmail('not-an-email'), false);
    assert.equal(isValidEmail('user@localhost'), false);
    assert.equal(isValidEmail('user@domain..com'), false);
    assert.equal(isValidEmail('user@-domain.com'), false);
    assert.equal(isValidEmail('user name@acme.io'), false);
    assert.equal(isValidEmail(`${'a'.repeat(65)}@acme.io`), false);
  });

  it('validates message length and control chars', () => {
    assert.equal(
      validateFeedbackInput({ email: 'a@acme.io', message: 'too short' }).ok,
      false,
    );
    assert.equal(
      validateFeedbackInput({
        email: 'a@acme.io',
        message: 'x'.repeat(MAX_MESSAGE_LENGTH + 1),
      }).ok,
      false,
    );
    assert.equal(
      validateFeedbackInput({
        email: 'a@acme.io',
        message: 'Hello world\x00injected',
      }).ok,
      false,
    );

    const valid = validateFeedbackInput({
      email: '  Alice@Acme.io ',
      message:
        '  Interested in enterprise pricing for 500 tenants.\r\nThanks! ',
    });
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.data.email, 'Alice@Acme.io');
      assert.equal(valid.data.normalizedEmail, 'alice@acme.io');
      assert.equal(
        valid.data.message,
        'Interested in enterprise pricing for 500 tenants.\nThanks!',
      );
    }
  });
});

describe('evaluateSpam heuristics', () => {
  const legitMessages = [
    {
      email: 'cto@acme.io',
      message:
        'Hi, we are building a multi-tenant B2B SaaS app and interested in Nile Enterprise pricing for ~2000 tenants. Can we schedule a demo?',
    },
    {
      email: 'security@fintech.co',
      message:
        'Looking to migrate from Supabase/Neon to Nile. Do you support HIPAA BAA and SOC2 Type II?',
    },
    {
      email: 'dev@startup.dev',
      message:
        'We hit an error using @niledatabase/server with Next.js 15: https://github.com/myorg/myrepo/issues/42 — can someone take a look?',
    },
    {
      email: 'founder@company.io',
      message:
        'Hi! Checking if Nile supports logical replication in AWS us-east-1. Our stack: https://acme.com and https://github.com/acme',
    },
    {
      email: 'ops@saas.com',
      message:
        'Workspace id: 0195c8a1-2b3c-4d5e-8f90-123456789abc\n--------\nNeed help deleting this workspace.',
    },
    {
      email: 'jean@bonjour.fr',
      message:
        'Bonjour, nous cherchons une base de données Postgres multi-tenant pour notre application SaaS.',
    },
    {
      email: 'eng@agency.io',
      message:
        'We are a digital marketing agency looking for a multi-tenant Postgres database for our client portals.',
    },
    {
      email: 'dba@corp.com',
      message:
        'SELECT TENANT_ID, COUNT(*) FROM ORDERS GROUP BY TENANT_ID ORDER BY COUNT(*) DESC LIMIT 100',
    },
    {
      email: 'joe+test@gmail.com',
      message: 'Testing the new contact form spam filter after deployment.',
    },
  ];

  for (const sample of legitMessages) {
    it(`allows legitimate message from ${sample.email}`, () => {
      const result = evaluateSpam({
        email: sample.email,
        message: sample.message,
        elapsedMs: 12_000,
        hasOriginHeader: true,
      });
      assert.equal(
        result.isSpam,
        false,
        `Unexpectedly flagged legit message (${result.score}): ${result.reasons.join(', ')}`,
      );
    });
  }

  const spamCases: Array<{
    name: string;
    input: Parameters<typeof evaluateSpam>[0];
  }> = [
    {
      name: 'honeypot filled',
      input: {
        email: 'human@acme.io',
        message: 'Interested in enterprise pricing for our SaaS.',
        honeypot: 'https://bot-filled.example',
        elapsedMs: 5000,
      },
    },
    {
      name: 'submitted too fast',
      input: {
        email: 'human@acme.io',
        message: 'Interested in enterprise pricing for our SaaS.',
        elapsedMs: MIN_FORM_FILL_MS - 100,
      },
    },
    {
      name: 'duplicate message content',
      input: {
        email: 'human@acme.io',
        message: 'Interested in enterprise pricing for our SaaS.',
        elapsedMs: 5000,
        isDuplicateContent: true,
      },
    },
    {
      name: 'disposable email domain',
      input: {
        email: 'throwaway@mailinator.com',
        message: 'Hello, I have a quick question about pricing.',
        elapsedMs: 5000,
      },
    },
    {
      name: 'disposable email subdomain',
      input: {
        email: 'bot@sub.yopmail.com',
        message: 'Hello, I have a quick question about pricing.',
        elapsedMs: 5000,
      },
    },
    {
      name: 'message equals email',
      input: {
        email: 'spammer@domain.com',
        message: 'spammer@domain.com',
        elapsedMs: 5000,
      },
    },
    {
      name: 'SEO and backlink cold outreach',
      input: {
        email: 'growth@seoking.biz',
        message:
          'Hi! Your site is not on the first page of Google. Our SEO services and link building can boost your website organic traffic today!',
        elapsedMs: 8000,
      },
    },
    {
      name: 'agency cold email with unsubscribe footer',
      input: {
        email: 'sales@leadsagency.co',
        message:
          'Want 10,000 qualified B2B leads from our cold email outreach? Reply STOP to unsubscribe.',
        elapsedMs: 8000,
      },
    },
    {
      name: 'off-platform telegram solicitation with URL shortener',
      input: {
        email: 'promo@outreach.net',
        message:
          'Check out our offer at https://bit.ly/3spamoffer and message me on Telegram @promo123',
        elapsedMs: 8000,
      },
    },
    {
      name: 'casino / gambling spam',
      input: {
        email: 'promo@luckyslots.xyz',
        message:
          'Best online casino slot gacor bonus 2026! Visit https://win1.xyz https://win2.xyz https://win3.xyz',
        elapsedMs: 8000,
      },
    },
    {
      name: 'get-rich-quick crypto scam',
      input: {
        email: 'trader@cryptobot.io',
        message: 'Earn $5,000 daily with our automated trading system!',
        elapsedMs: 8000,
      },
    },
    {
      name: 'BBCode link injection',
      input: {
        email: 'bot@forumspam.org',
        message: 'Nice website [url=https://spam.example]cheap deals[/url]!',
        elapsedMs: 8000,
      },
    },
    {
      name: 'HTML anchor + URL shortener',
      input: {
        email: 'bot@htmlspam.org',
        message:
          'Visit <a href="https://bit.ly/abc123">our special offer</a> now',
        elapsedMs: 8000,
      },
    },
    {
      name: 'excessive URLs (4+)',
      input: {
        email: 'links@spam.org',
        message:
          'Check out https://a.example https://b.example https://c.example https://d.example',
        elapsedMs: 8000,
      },
    },
    {
      name: 'bare URL only',
      input: {
        email: 'drop@spam.org',
        message: 'https://spam-link-drop.example/promo',
        elapsedMs: 8000,
      },
    },
    {
      name: 'zero-width obfuscated SEO spam',
      input: {
        email: 'sneaky@seo.biz',
        message:
          'S\u200BE\u200BO s\u200Be\u200Br\u200Bv\u200Bi\u200Bc\u200Be\u200Bs for your site!',
        elapsedMs: 8000,
      },
    },
    {
      name: 'repeated keyboard mash pattern',
      input: {
        email: 'bot@test.io',
        message: 'asdfasdfasdfasdf',
        elapsedMs: 8000,
      },
    },
    {
      name: 'low character diversity',
      input: {
        email: 'bot@test.io',
        message: 'aaaaaaaaaaaaaaaaaaaa',
        elapsedMs: 8000,
      },
    },
    {
      name: 'single gibberish consonant blob',
      input: {
        email: 'bot@test.io',
        message: 'XqWkLpMnBvCxZrTyUiOp',
        elapsedMs: 8000,
      },
    },
    {
      name: 'multi-word gibberish',
      input: {
        email: 'bot@test.io',
        message: 'Xqwkplmbv Bvcztrfgh Mnklpqwzx',
        elapsedMs: 8000,
      },
    },
  ];

  for (const tc of spamCases) {
    it(`catches spam: ${tc.name}`, () => {
      const result = evaluateSpam(tc.input);
      assert.equal(
        result.isSpam,
        true,
        `Expected spam for "${tc.name}" (score=${result.score}, reasons=${result.reasons.join(',')})`,
      );
    });
  }

  it('detects disposable email domains accurately', () => {
    assert.equal(isDisposableEmailDomain('foo@guerrillamail.com'), true);
    assert.equal(isDisposableEmailDomain('foo@sub.mailinator.com'), true);
    assert.equal(isDisposableEmailDomain('foo@thenile.dev'), false);
  });
});

describe('protection utilities', () => {
  beforeEach(() => {
    resetProtectionStateForTests();
  });

  it('issues, verifies, expires, and prevents replay of signed tokens', () => {
    const t0 = 1_700_000_000_000;
    const token = issueFormToken(t0);
    assert.ok(token);

    const valid = verifyFormToken(token, t0 + 5000);
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.elapsedMs, 5000);
      markTokenUsed(valid.nonce, t0 + 5000);
    }

    const replayed = verifyFormToken(token, t0 + 6000);
    assert.deepEqual(replayed, { ok: false, reason: 'replayed' });

    const freshToken = issueFormToken(t0)!;
    const expired = verifyFormToken(freshToken, t0 + 3 * 60 * 60 * 1000);
    assert.deepEqual(expired, { ok: false, reason: 'expired' });

    const tampered = `${freshToken.slice(0, -2)}xx`;
    assert.deepEqual(verifyFormToken(tampered, t0 + 5000), {
      ok: false,
      reason: 'invalid',
    });
  });

  it('validates Origin, Referer, and Sec-Fetch-Site headers', () => {
    assert.equal(
      checkOrigin({
        headers: new Headers({
          host: 'www.thenile.dev',
          origin: 'https://www.thenile.dev',
          'sec-fetch-site': 'same-origin',
        }),
      }).allowed,
      true,
    );

    assert.equal(
      checkOrigin({
        headers: new Headers({
          host: 'www.thenile.dev',
          origin: 'https://evil.example',
        }),
      }).allowed,
      false,
    );

    assert.equal(
      checkOrigin({
        headers: new Headers({
          host: 'www.thenile.dev',
          'sec-fetch-site': 'cross-site',
        }),
      }).allowed,
      false,
    );
  });

  it('extracts client IP prioritizing x-real-ip then forwarded headers', () => {
    assert.equal(
      getClientIp({
        headers: new Headers({
          'x-real-ip': '203.0.113.10',
          'x-forwarded-for': '198.51.100.1, 10.0.0.1',
        }),
      }),
      '203.0.113.10',
    );
    assert.equal(
      getClientIp({
        headers: new Headers({
          'x-forwarded-for': '198.51.100.2, 10.0.0.1',
        }),
      }),
      '198.51.100.2',
    );
  });

  it('enforces sliding-window memory rate limiting and resets after window', () => {
    const start = 1_700_000_000_000;
    for (let i = 0; i < 5; i++) {
      const res = checkMemoryRateLimit('ip', '203.0.113.9', start + i * 1000);
      assert.equal(res.rateLimited, false);
    }
    const blocked = checkMemoryRateLimit('ip', '203.0.113.9', start + 6000);
    assert.equal(blocked.rateLimited, true);
    assert.ok(blocked.retryAfterSeconds > 0);

    const afterWindow = checkMemoryRateLimit(
      'ip',
      '203.0.113.9',
      start + 11 * 60 * 1000,
    );
    assert.equal(afterWindow.rateLimited, false);
  });

  it('detects normalized duplicate messages within window', () => {
    const t0 = 1_700_000_000_000;
    assert.equal(isDuplicateMessage('Check out our SEO offer!', t0), false);
    recordMessageHash('Check out our SEO offer!', t0);
    assert.equal(
      isDuplicateMessage('  check   out our seo offer??? ', t0 + 1000),
      true,
    );
    assert.equal(
      isDuplicateMessage('Check out our SEO offer!', t0 + 31 * 60 * 1000),
      false,
    );
  });
});

describe('/api/feedback route handlers', () => {
  const originalFetch = globalThis.fetch;
  const originalContactUs = process.env.CONTACT_US;
  const originalDisableLogging = process.env.DISABLE_LOGGING;
  let slackCalls: Array<{ url: string; body: unknown }> = [];

  beforeEach(() => {
    resetProtectionStateForTests();
    slackCalls = [];
    process.env.CONTACT_US = 'https://hooks.slack.com/services/T000/B000/XXX';
    process.env.DISABLE_LOGGING = '1';
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      slackCalls.push({
        url: String(input),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return new Response('ok', { status: 200 });
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalContactUs === undefined) {
      delete process.env.CONTACT_US;
    } else {
      process.env.CONTACT_US = originalContactUs;
    }
    if (originalDisableLogging === undefined) {
      delete process.env.DISABLE_LOGGING;
    } else {
      process.env.DISABLE_LOGGING = originalDisableLogging;
    }
  });

  function makeRequest(
    body: unknown,
    headers: Record<string, string> = {},
  ): NextRequest {
    return new NextRequest('https://www.thenile.dev/api/feedback', {
      method: 'POST',
      headers: {
        host: 'www.thenile.dev',
        origin: 'https://www.thenile.dev',
        'content-type': 'application/json',
        'x-real-ip': '203.0.113.50',
        ...headers,
      },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  }

  it('mints a non-cacheable challenge token on GET', async () => {
    const req = new NextRequest('https://www.thenile.dev/api/feedback', {
      method: 'GET',
      headers: {
        host: 'www.thenile.dev',
        'x-real-ip': '203.0.113.50',
      },
    });
    const res = await GET(req);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const data = (await res.json()) as { token?: string };
    assert.ok(data.token);
  });

  it('rejects cross-origin POST requests with 403', async () => {
    const token = issueFormToken(Date.now() - 5000)!;
    const res = await POST(
      makeRequest(
        {
          email: 'alice@acme.io',
          message: 'Interested in Nile enterprise pricing for our platform.',
          token,
        },
        { origin: 'https://evil.example' },
      ),
    );
    assert.equal(res.status, 403);
    assert.equal(slackCalls.length, 0);
  });

  it('rejects direct POST requests missing a signed token', async () => {
    const res = await POST(
      makeRequest({
        email: 'alice@acme.io',
        message: 'Interested in Nile enterprise pricing for our platform.',
      }),
    );
    assert.equal(res.status, 400);
    const data = (await res.json()) as { code?: string };
    assert.equal(data.code, 'INVALID_TOKEN');
    assert.equal(slackCalls.length, 0);
  });

  it('silently drops honeypot, fast-submit, and heuristic spam without posting to Slack', async () => {
    const token1 = issueFormToken(Date.now() - 5000)!;
    const hpRes = await POST(
      makeRequest({
        email: 'bot@acme.io',
        message: 'Interested in Nile enterprise pricing for our platform.',
        companyUrl: 'https://spam.example',
        token: token1,
      }),
    );
    assert.equal(hpRes.status, 200);
    assert.equal(slackCalls.length, 0);

    const fastToken = issueFormToken(Date.now() - 200)!;
    const fastRes = await POST(
      makeRequest({
        email: 'bot2@acme.io',
        message: 'Interested in Nile enterprise pricing for our platform.',
        token: fastToken,
      }),
    );
    assert.equal(fastRes.status, 200);
    assert.equal(slackCalls.length, 0);

    const token3 = issueFormToken(Date.now() - 5000)!;
    const spamRes = await POST(
      makeRequest({
        email: 'seo@agency.biz',
        message:
          'We can get you on the first page of Google with our SEO services and free website audit!',
        token: token3,
      }),
    );
    assert.equal(spamRes.status, 200);
    assert.equal(slackCalls.length, 0);
  });

  it('forwards legitimate feedback to Slack, allows retry after validation error, and blocks replays/duplicates', async () => {
    const token = issueFormToken(Date.now() - 5000)!;

    // First attempt fails validation (message too short) — token should NOT be consumed
    const invalidRes = await POST(
      makeRequest({
        email: 'alice@acme.io',
        message: 'short',
        token,
      }),
    );
    assert.equal(invalidRes.status, 400);
    assert.equal(slackCalls.length, 0);

    // Retry with valid message using same token succeeds
    const validRes = await POST(
      makeRequest({
        email: 'alice@acme.io',
        message:
          'We are migrating 1,500 B2B tenants to Postgres and would love a demo.',
        token,
      }),
    );
    assert.equal(validRes.status, 200);
    assert.equal(slackCalls.length, 1);

    // Replay of same token is silently dropped
    const replayRes = await POST(
      makeRequest({
        email: 'alice@acme.io',
        message: 'A totally different second message with the old token.',
        token,
      }),
    );
    assert.equal(replayRes.status, 200);
    assert.equal(slackCalls.length, 1);

    // Identical message from another IP/email with a fresh token is caught as duplicate
    const freshToken = issueFormToken(Date.now() - 5000)!;
    const dupRes = await POST(
      makeRequest(
        {
          email: 'other@other.io',
          message:
            'We are migrating 1,500 B2B tenants to Postgres and would love a demo.',
          token: freshToken,
        },
        { 'x-real-ip': '203.0.113.99' },
      ),
    );
    assert.equal(dupRes.status, 200);
    assert.equal(slackCalls.length, 1);
  });

  it('enforces IP rate limits and email rate limits with 429 and Retry-After', async () => {
    for (let i = 0; i < 5; i++) {
      const token = issueFormToken(Date.now() - 5000)!;
      const res = await POST(
        makeRequest(
          {
            email: `user${i}@acme.io`,
            message: `Legitimate enterprise question number ${i} about Nile Postgres.`,
            token,
          },
          { 'x-real-ip': '198.51.100.77' },
        ),
      );
      assert.equal(res.status, 200);
    }

    const limitedIpRes = await POST(
      makeRequest(
        {
          email: 'user5@acme.io',
          message: 'Sixth legitimate request from the same IP in 10 minutes.',
          token: issueFormToken(Date.now() - 5000)!,
        },
        { 'x-real-ip': '198.51.100.77' },
      ),
    );
    assert.equal(limitedIpRes.status, 429);
    assert.ok(Number(limitedIpRes.headers.get('retry-after')) > 0);

    // Same email rotating across 4 distinct IPs should hit email limit (3 per 10m)
    for (let i = 0; i < 3; i++) {
      const res = await POST(
        makeRequest(
          {
            email: 'repeat@acme.io',
            message: `Distinct message variant ${i} from rotating IP for Nile demo.`,
            token: issueFormToken(Date.now() - 5000)!,
          },
          { 'x-real-ip': `198.51.100.${10 + i}` },
        ),
      );
      assert.equal(res.status, 200);
    }

    const limitedEmailRes = await POST(
      makeRequest(
        {
          email: 'REPEAT@acme.io',
          message:
            'Fourth message from same email on a new rotating IP address.',
          token: issueFormToken(Date.now() - 5000)!,
        },
        { 'x-real-ip': '198.51.100.14' },
      ),
    );
    assert.equal(limitedEmailRes.status, 429);
  });

  it('handles oversized payloads, malformed JSON, expired tokens, and Slack 502 retries cleanly', async () => {
    const hugeRes = await POST(
      makeRequest(
        JSON.stringify({
          email: 'alice@acme.io',
          message: 'a'.repeat(20_000),
          token: issueFormToken(Date.now() - 5000)!,
        }),
        { 'x-real-ip': '198.51.100.200' },
      ),
    );
    assert.equal(hugeRes.status, 413);

    const badJsonRes = await POST(
      makeRequest('{not-json', { 'x-real-ip': '198.51.100.201' }),
    );
    assert.equal(badJsonRes.status, 400);

    const expiredToken = issueFormToken(Date.now() - 3 * 60 * 60 * 1000)!;
    const expiredRes = await POST(
      makeRequest(
        {
          email: 'alice@acme.io',
          message: 'Valid message with an expired session token.',
          token: expiredToken,
        },
        { 'x-real-ip': '198.51.100.202' },
      ),
    );
    assert.equal(expiredRes.status, 400);
    const expiredBody = (await expiredRes.json()) as { code?: string };
    assert.equal(expiredBody.code, 'TOKEN_EXPIRED');

    // Simulate transient Slack 500 -> returns 502 and does not consume token/hash
    let shouldFailSlack = true;
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      slackCalls.push({
        url: String(input),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return new Response(shouldFailSlack ? 'error' : 'ok', {
        status: shouldFailSlack ? 500 : 200,
      });
    }) as typeof fetch;

    const retryToken = issueFormToken(Date.now() - 5000)!;
    const payload = {
      email: 'retry@acme.io',
      message: 'Transient Slack outage should allow retrying this message.',
      token: retryToken,
    };

    const failRes = await POST(
      makeRequest(payload, { 'x-real-ip': '198.51.100.203' }),
    );
    assert.equal(failRes.status, 502);

    shouldFailSlack = false;
    const retryRes = await POST(
      makeRequest(payload, { 'x-real-ip': '198.51.100.203' }),
    );
    assert.equal(retryRes.status, 200);
    assert.equal(slackCalls.length, 2);
  });
});
