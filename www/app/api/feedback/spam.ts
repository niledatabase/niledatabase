export const MAX_EMAIL_LENGTH = 254;
export const MIN_MESSAGE_LENGTH = 10;
export const MAX_MESSAGE_LENGTH = 2000;
export const MIN_FORM_FILL_MS = 1500;
export const SPAM_SCORE_THRESHOLD = 5;

export type ValidatedFeedbackInput = {
  email: string;
  normalizedEmail: string;
  message: string;
  honeypot: string;
  token: string;
};

export type ValidationResult =
  | { ok: true; data: ValidatedFeedbackInput }
  | { ok: false; error: string };

export type SpamEvaluationInput = {
  email: string;
  message: string;
  honeypot?: string;
  elapsedMs?: number;
  hasOriginHeader?: boolean;
  isDuplicateContent?: boolean;
};

export type SpamEvaluationResult = {
  isSpam: boolean;
  score: number;
  threshold: number;
  reasons: string[];
};

const INVISIBLE_CHAR_REGEX =
  /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD]/g;
const CONTROL_CHAR_REGEX = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/;

const URL_REGEX =
  /https?:\/\/[^\s<>"')]+|\bwww\.[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,63}(?:\/[^\s<>"')]*)?/gi;

const UUID_OR_HEX_REGEX =
  /\b(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|0x[0-9a-f]{6,})\b/gi;

const EMAIL_IN_TEXT_REGEX = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,63}/gi;

const URL_SHORTENER_DOMAINS = new Set([
  'bit.ly',
  'tinyurl.com',
  'rb.gy',
  'cutt.ly',
  'shorturl.at',
  'goo.gl',
  'ow.ly',
  'is.gd',
  'rebrand.ly',
  'tiny.cc',
  'v.gd',
  'clck.ru',
  'surl.li',
  'bl.ink',
  'short.io',
]);

const BARE_SHORTENER_REGEX =
  /(?:^|[\s(])(?:bit\.ly|tinyurl\.com|rb\.gy|cutt\.ly|shorturl\.at|goo\.gl|ow\.ly|is\.gd|rebrand\.ly|tiny\.cc|v\.gd|clck\.ru|surl\.li)\/[^\s<>"')]+/i;

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  '10minutemail.com',
  '10minutemail.net',
  '20minutemail.com',
  'burnermail.io',
  'discard.email',
  'dispostable.com',
  'emailondeck.com',
  'fakeinbox.com',
  'getairmail.com',
  'getnada.com',
  'grr.la',
  'guerrillamail.biz',
  'guerrillamail.com',
  'guerrillamail.de',
  'guerrillamail.info',
  'guerrillamail.net',
  'guerrillamail.org',
  'guerrillamailblock.com',
  'harakirimail.com',
  'inboxbear.com',
  'jetable.org',
  'mailcatch.com',
  'maildrop.cc',
  'mailinator.com',
  'mailinator.net',
  'mailinator2.com',
  'mailnesia.com',
  'mailnull.com',
  'mailsac.com',
  'mailtemp.info',
  'mintemail.com',
  'moakt.com',
  'mohmal.com',
  'mytemp.email',
  'nada.email',
  'nada.ltd',
  'pokemail.net',
  'sharklasers.com',
  'spam4.me',
  'spambox.us',
  'spamgourmet.com',
  'temp-mail.io',
  'temp-mail.org',
  'tempail.com',
  'tempinbox.com',
  'tempmail.com',
  'tempmail.dev',
  'tempmail.net',
  'tempmail.plus',
  'tempmailo.com',
  'throwaway.email',
  'throwawaymail.com',
  'tmpmail.net',
  'tmpmail.org',
  'trash-mail.com',
  'trashmail.com',
  'trashmail.de',
  'trashmail.me',
  'trashmail.net',
  'yopmail.com',
  'yopmail.fr',
  'yopmail.net',
]);

const HIGH_CONFIDENCE_SPAM_PATTERNS: Array<{ reason: string; regex: RegExp }> =
  [
    {
      reason: 'illicit_or_scam_keywords',
      regex:
        /\b(?:viagra|cialis|levitra|kamagra|online\s+casino|slot\s+gacor|judi\s+online|poker\s+bonus|sports\s+betting|payday\s+loan|binary\s+options?|forex\s+signals?|crypto\s+recovery|recover\s+(?:your\s+)?(?:stolen|lost)\s+(?:crypto|funds|bitcoin)|escort\s+service|buy\s+backlinks|cheap\s+seo|adult\s+dating|porn\s+site)\b/i,
    },
    {
      reason: 'get_rich_quick',
      regex:
        /\b(?:earn|make)\s+\$?\d[\d,.]*\s*(?:per\s+day|daily|a\s+day|per\s+week|weekly)\b/i,
    },
  ];

const OUTREACH_SPAM_CATEGORIES: Array<{
  reason: string;
  weight: number;
  regex: RegExp;
}> = [
  {
    reason: 'seo_spam',
    weight: 3,
    regex:
      /\b(?:first\s+page\s+of\s+google|page\s*(?:#?1|one)\s+(?:of|on)\s+google|google\s+rank(?:ing|s)?|search\s+engine\s+optimization|seo\s+(?:service|agency|expert|specialist|audit|package|campaign)s?|link\s+building|guest\s+post(?:ing|s)?|domain\s+authority|backlinks?\s+(?:profile|service|building|package)|organic\s+traffic|rank\s+#?1\s+on\s+google)\b/i,
  },
  {
    reason: 'agency_outreach',
    weight: 3,
    regex:
      /\b(?:free\s+website\s+audit|website\s+redesign|redesign\s+your\s+website|digital\s+marketing\s+agency|web\s+design\s+(?:agency|company|services?)|lead\s+generation\s+(?:agency|services?)|qualified\s+(?:b2b\s+)?leads|cold\s+email\s+(?:outreach|campaign|services?)|buy\s+(?:followers|likes|subscribers|traffic|views)|guaranteed\s+(?:traffic|results|leads|rankings?)|skyrocket\s+your\s+(?:sales|traffic|revenue|business)|boost\s+your\s+(?:website|seo|ranking|traffic|sales))\b/i,
  },
  {
    reason: 'mass_blast_footer',
    weight: 3,
    regex:
      /\b(?:reply\s+["']?stop["']?|to\s+unsubscribe|opt[\s-]?out\s+(?:here|at|of\s+future)|remove\s+from\s+(?:this|our)\s+list|no\s+longer\s+wish\s+to\s+receive)\b/i,
  },
  {
    reason: 'off_platform_solicitation',
    weight: 3,
    regex:
      /\b(?:(?:contact|reach|message|dm|chat\s+with)\s+(?:me|us)\s+on\s+(?:telegram|whatsapp|skype)|(?:telegram|whatsapp)\s*[:\-]\s*[@+]?[\w\d\s-]{4,}|(?:https?:\/\/)?(?:t\.me|wa\.me)\/[\w+.-]+)/i,
  },
];

export function isValidEmail(email: string): boolean {
  if (!email || email.length > MAX_EMAIL_LENGTH) {
    return false;
  }
  if (/[\s\x00-\x1f\x7f]/.test(email)) {
    return false;
  }

  const parts = email.split('@');
  if (parts.length !== 2) {
    return false;
  }

  const [local, domain] = parts;
  if (
    !local ||
    local.length > 64 ||
    local.startsWith('.') ||
    local.endsWith('.') ||
    local.includes('..')
  ) {
    return false;
  }

  if (
    !domain ||
    domain.length > 253 ||
    domain.startsWith('.') ||
    domain.endsWith('.') ||
    domain.includes('..') ||
    !domain.includes('.')
  ) {
    return false;
  }

  const labels = domain.toLowerCase().split('.');
  const tld = labels[labels.length - 1];
  if (!/^[a-z]{2,63}$/.test(tld)) {
    return false;
  }

  return labels.every(
    (label) =>
      label.length >= 1 &&
      label.length <= 63 &&
      /^[a-z0-9-]+$/.test(label) &&
      !label.startsWith('-') &&
      !label.endsWith('-'),
  );
}

export function validateFeedbackInput(raw: unknown): ValidationResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Invalid request payload.' };
  }

  const record = raw as Record<string, unknown>;
  const rawEmail = typeof record.email === 'string' ? record.email : '';
  const rawMessage = typeof record.message === 'string' ? record.message : '';
  const honeypot =
    typeof record.companyUrl === 'string' ? record.companyUrl.trim() : '';
  const token = typeof record.token === 'string' ? record.token.trim() : '';

  const email = rawEmail.trim();
  const message = rawMessage.replace(/\r\n?/g, '\n').trim();

  if (!isValidEmail(email)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }

  if (CONTROL_CHAR_REGEX.test(message)) {
    return { ok: false, error: 'Message contains invalid characters.' };
  }

  if (message.length < MIN_MESSAGE_LENGTH) {
    return {
      ok: false,
      error: `Please enter a message of at least ${MIN_MESSAGE_LENGTH} characters.`,
    };
  }

  if (message.length > MAX_MESSAGE_LENGTH) {
    return {
      ok: false,
      error: `Message must be ${MAX_MESSAGE_LENGTH.toLocaleString('en-US')} characters or fewer.`,
    };
  }

  return {
    ok: true,
    data: {
      email,
      normalizedEmail: email.toLowerCase(),
      message,
      honeypot,
      token,
    },
  };
}

export function isDisposableEmailDomain(email: string): boolean {
  const atIndex = email.lastIndexOf('@');
  if (atIndex === -1) {
    return false;
  }
  const domain = email.slice(atIndex + 1).toLowerCase();
  if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) {
    return true;
  }
  const parts = domain.split('.');
  if (parts.length > 2) {
    const parentDomain = parts.slice(-2).join('.');
    return DISPOSABLE_EMAIL_DOMAINS.has(parentDomain);
  }
  return false;
}

function extractUrls(text: string): string[] {
  const matches = text.match(URL_REGEX) ?? [];
  const unique = new Set<string>();
  for (const match of matches) {
    unique.add(match.replace(/[.,;:!?]+$/, '').toLowerCase());
  }
  return Array.from(unique);
}

function getHostname(url: string): string | null {
  try {
    const withProtocol = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    return new URL(withProtocol).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

function isGibberishLatinWord(word: string): boolean {
  const letters = word.replace(/[^a-zA-Z]/g, '');
  if (letters.length < 8) {
    return false;
  }
  const vowels = (letters.match(/[aeiouyAEIOUY]/g) ?? []).length;
  const vowelRatio = vowels / letters.length;

  if (vowels === 0 || vowelRatio < 0.12) {
    return true;
  }
  if (/[bcdfghjklmnpqrstvwxz]{6,}/i.test(letters)) {
    return true;
  }

  // Chaotic alternating case + digits typical of automated random tokens
  let caseTransitions = 0;
  for (let i = 1; i < letters.length; i++) {
    const prevUpper = letters[i - 1] >= 'A' && letters[i - 1] <= 'Z';
    const currUpper = letters[i] >= 'A' && letters[i] <= 'Z';
    if (prevUpper !== currUpper) {
      caseTransitions++;
    }
  }
  const hasDigits = /\d/.test(word);
  if (
    letters.length >= 12 &&
    caseTransitions >= 5 &&
    (hasDigits || vowelRatio < 0.25)
  ) {
    return true;
  }

  return false;
}

function detectGibberish(prose: string): string | null {
  const trimmed = prose.trim();
  const noSpace = trimmed.replace(/\s+/g, '');

  if (noSpace.length >= 12) {
    const uniqueChars = new Set(noSpace.toLowerCase()).size;
    if (uniqueChars <= 3) {
      return 'low_char_diversity';
    }
    if (/^(.{2,6})\1{2,}$/i.test(noSpace)) {
      return 'repeated_pattern';
    }
  }

  const words = trimmed.split(/\s+/).filter(Boolean);
  if (
    words.length === 1 &&
    /^[a-zA-Z0-9]+$/.test(words[0]) &&
    words[0].length >= 12
  ) {
    if (isGibberishLatinWord(words[0])) {
      return 'gibberish_blob';
    }
  }

  if (words.length >= 2) {
    const asciiLettersCount = (noSpace.match(/[a-zA-Z]/g) ?? []).length;
    if (noSpace.length > 0 && asciiLettersCount / noSpace.length >= 0.8) {
      const longWords = words.filter(
        (w) => /^[a-zA-Z0-9]+$/.test(w) && w.length >= 8,
      );
      if (longWords.length >= 2) {
        const gibberishCount = longWords.filter(isGibberishLatinWord).length;
        if (gibberishCount / longWords.length >= 0.6) {
          return 'gibberish_words';
        }
      }
    }
  }

  return null;
}

export function evaluateSpam(input: SpamEvaluationInput): SpamEvaluationResult {
  let score = 0;
  const reasons: string[] = [];

  const add = (points: number, reason: string) => {
    score += points;
    reasons.push(reason);
  };

  if (input.honeypot && input.honeypot.trim().length > 0) {
    add(10, 'honeypot_filled');
  }

  if (
    typeof input.elapsedMs === 'number' &&
    input.elapsedMs < MIN_FORM_FILL_MS
  ) {
    add(10, 'submitted_too_fast');
  }

  if (input.isDuplicateContent) {
    add(SPAM_SCORE_THRESHOLD, 'duplicate_message');
  }

  if (isDisposableEmailDomain(input.email)) {
    add(SPAM_SCORE_THRESHOLD, 'disposable_email');
  }

  const invisibleMatches = input.message.match(INVISIBLE_CHAR_REGEX);
  if (invisibleMatches && invisibleMatches.length >= 3) {
    add(4, 'invisible_char_obfuscation');
  }

  const cleanMessage = input.message.replace(INVISIBLE_CHAR_REGEX, '').trim();

  if (cleanMessage.toLowerCase() === input.email.trim().toLowerCase()) {
    add(SPAM_SCORE_THRESHOLD, 'message_equals_email');
  }

  if (/\[url(?:=|\])|\[link(?:=|\])/i.test(cleanMessage)) {
    add(SPAM_SCORE_THRESHOLD, 'bbcode_link');
  }

  if (/<a\s+[^>]*href\s*=/i.test(cleanMessage)) {
    add(4, 'html_anchor');
  }

  const urls = extractUrls(cleanMessage);
  if (urls.length >= 4) {
    add(5, 'excessive_urls');
  } else if (urls.length === 3) {
    add(3, 'multiple_urls');
  } else if (urls.length === 2) {
    add(1, 'two_urls');
  }

  const hasShortener =
    urls.some((url) => {
      const host = getHostname(url);
      return host !== null && URL_SHORTENER_DOMAINS.has(host);
    }) || BARE_SHORTENER_REGEX.test(cleanMessage);

  if (hasShortener) {
    add(3, 'url_shortener');
  }

  for (const pattern of HIGH_CONFIDENCE_SPAM_PATTERNS) {
    if (pattern.regex.test(cleanMessage)) {
      add(SPAM_SCORE_THRESHOLD, pattern.reason);
    }
  }

  for (const category of OUTREACH_SPAM_CATEGORIES) {
    if (category.regex.test(cleanMessage)) {
      add(category.weight, category.reason);
    }
  }

  // Strip URLs, emails, and UUIDs/hex tokens before prose heuristics
  const prose = cleanMessage
    .replace(URL_REGEX, ' ')
    .replace(EMAIL_IN_TEXT_REGEX, ' ')
    .replace(UUID_OR_HEX_REGEX, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (urls.length >= 1) {
    const proseAlphaNum = prose.replace(/[^\p{L}\p{N}]/gu, '');
    if (proseAlphaNum.length < 3) {
      add(SPAM_SCORE_THRESHOLD, 'bare_url_only');
    } else if (prose.length < 15) {
      add(2, 'mostly_url');
    }
  }

  if (/([a-zA-Z0-9!?$])\1{7,}/.test(prose)) {
    add(3, 'repeated_chars');
  }

  const gibberishReason = detectGibberish(prose);
  if (gibberishReason) {
    add(SPAM_SCORE_THRESHOLD, gibberishReason);
  }

  const asciiLetters = prose.replace(/[^a-zA-Z]/g, '');
  if (asciiLetters.length >= 30) {
    const uppercaseCount = (asciiLetters.match(/[A-Z]/g) ?? []).length;
    if (uppercaseCount / asciiLetters.length > 0.75) {
      add(2, 'excessive_caps');
    }
  }

  if (input.hasOriginHeader === false) {
    add(2, 'missing_origin');
  }

  return {
    isSpam: score >= SPAM_SCORE_THRESHOLD,
    score,
    threshold: SPAM_SCORE_THRESHOLD,
    reasons,
  };
}
