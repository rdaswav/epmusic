// Client administration sign-in (C-16): a one-time six-digit code by email, then a signed session cookie.
// No Cloudflare account is needed: the allowed addresses are the Worker secret ADMIN_EMAILS
// (comma-separated, case-insensitive) and every key is derived from the Worker secret
// ADMIN_SESSION_SECRET (at least 32 bytes). Either one missing: every /api/manage/* route answers 503.
//
//   POST /api/manage/login  {email, cf-turnstile-response}
//        Same 200 answer whether or not the address is allowed. For an allowed address only: a code
//        from crypto.getRandomValues, stored as HMAC(secret, email + code) in D1 with a 10-minute
//        expiry and an attempt counter, emailed through Resend. Rate limits (D1 counter): 5 an hour
//        and 10 a day per address, 20 an hour per IP.
//   POST /api/manage/verify {email, code}
//        Atomic attempt counter (5 checks per code, then the code is dead), constant-time compare,
//        single use. Also 30 an hour per IP and 20 wrong codes a day per address.
//        Success: a session row in D1 and the cookie
//          __Host-epm_manage=v1.<payload>.<HMAC>; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=43200
//        payload = {sid, email, iat, exp} (12 hours). Never the code or the allowlist.
//   POST /api/manage/logout  ends the session (D1) and clears the cookie.
// Passkeys (admin-passkeys.ts) are the quick way in: a fingerprint, face or device PIN, no email. They sign in
// for 30 days on that device. The emailed code stays as the way in on a new device, and as the way to add a
// passkey; it can also ask to be trusted for 30 days ({trust: true}).
// Every other /api/manage/* route: a valid cookie, a live session row, and the address still in
// ADMIN_EMAILS (re-read on every request). State-changing routes also need a same-origin Origin header
// and a non-form Content-Type (CSRF). Sign-ins, failures and every file or order action go to the D1
// table admin_audit (never a code, token or secret).
import { getCatalogue, type Catalogue } from './catalogue';
import type { D1Database } from './db';
import { emailSettingsOf, renderBlocks, sendEmail, type EmailEnv } from './email';
import { b64urlDecode, b64urlEncode, siteOrigin, timingSafeEqual } from './links';
import { isLimited, recordHits, sha256Hex } from './rate-limit';
import { turnstileUrl } from './test-overrides';
import { TURNSTILE_VERIFY_URL, verifyTurnstile } from './turnstile';

export const COOKIE_NAME = '__Host-epm_manage';
export const CODE_TTL_SECONDS = 10 * 60;
export const MAX_CODE_ATTEMPTS = 5;
export const SESSION_TTL_SECONDS = 12 * 3600;
/** A passkey sign-in, or an emailed-code sign-in that asked to keep this device signed in. */
export const TRUSTED_SESSION_TTL_SECONDS = 30 * 24 * 3600;
export const MIN_SECRET_BYTES = 32;
export const LIMITS = {
  loginPerEmailHour: 5,
  loginPerEmailDay: 10,
  loginPerIpHour: 20,
  verifyPerIpHour: 30,
  wrongCodesPerEmailDay: 20,
} as const;
const MAX_JSON_BYTES = 8 * 1024;
const MAX_TOKEN_LENGTH = 1024;
const CLOCK_SKEW_SECONDS = 30;
export const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/;

/**
 * Messages the /manage/ pages show (A-20). New wording, not site copy: needs the client's approval
 * (DECISIONS.md [C-16]). The `error` code next to each message is stable; the page may key on it.
 */
export const MANAGE_TEXT = {
  codeSent: 'If this address is allowed to sign in, a six-digit code is on its way. It works for 10 minutes.',
  signedIn: 'You are signed in.',
  signedOut: 'You are signed out.',
  invalidEmail: 'Please enter a valid email address.',
  invalidCode: 'That code is not right or has expired. Please check it, or ask for a new code.',
  verification: 'Verification failed. Please try again.',
  verificationDown: 'Verification is not available right now. Please try again.',
  tooMany: 'Too many attempts. Please wait a while and try again.',
  unauthenticated: 'Please sign in again.',
  passkeyFailed: 'That passkey did not work. Please try again, or ask for an emailed code instead.',
  passkeyAdded: 'Passkey added. Next time you can sign in with it.',
  passkeyRemoved: 'Passkey removed.',
  passkeyLimit: 'You have the most passkeys allowed. Remove one before adding another.',
  forbidden: 'This request was refused.',
  unsupportedType: 'This request was refused.',
  notConfigured: 'Sign-in is not available right now.',
  badRequest: 'The request was not valid.',
  notFound: 'Not found.',
  method: 'Method not allowed.',
  server: 'Something went wrong. Please try again.',
} as const;

/** The code email (new wording for the client's approval, like MANAGE_TEXT). {code} is the code. */
export const CODE_EMAIL = {
  subject: 'Your EPmusic sign-in code',
  body: 'Your sign-in code is {code}. It works for 10 minutes and only once.',
  ignore: 'If you did not ask to sign in, you can ignore this email.',
} as const;

export interface AdminEnv extends EmailEnv {
  DB: D1Database;
  ADMIN_EMAILS?: string;
  ADMIN_SESSION_SECRET?: string;
  TURNSTILE_SECRET_KEY?: string;
  /** Test-only, guarded in test-overrides.ts. */
  TURNSTILE_VERIFY_URL?: string;
  SITE_URL?: string;
}

export interface AuthDeps {
  fetch?: typeof fetch;
  now?: () => Date;
  catalogue?: Catalogue;
  /** The Worker's ctx.waitUntil: the code is stored and emailed after the answer, so timing does not tell allowed from not. */
  waitUntil?: (p: Promise<unknown>) => void;
}

export interface AdminSession { sid: string; email: string; iat: number; exp: number }

// ---------------------------------------------------------------- responses

const BASE_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-robots-tag': 'noindex',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
};

export function json(body: unknown, status = 200, headers: Record<string, string> | [string, string][] = {}): Response {
  const h = new Headers(BASE_HEADERS);
  for (const [k, v] of Array.isArray(headers) ? headers : Object.entries(headers)) h.append(k, v);
  return new Response(JSON.stringify(body), { status, headers: h });
}
export const fail = (error: string, message: string, status: number, headers: Record<string, string> = {}) =>
  json({ ok: false, error, message }, status, headers);

export const notConfigured = () => fail('not_configured', MANAGE_TEXT.notConfigured, 503);

/** One JSON log line. Never a code, token, secret or cookie. */
export function logLine(fields: Record<string, unknown>): void {
  console.log(JSON.stringify({ src: 'manage', ...fields }));
}

// ---------------------------------------------------------------- configuration

export const normaliseEmail = (v: unknown): string => (typeof v === 'string' ? v.trim().toLowerCase() : '');
export const isEmail = (s: string) => s.length >= 3 && s.length <= 254 && EMAIL_RE.test(s);

/** ADMIN_EMAILS as a set of lower-cased addresses; entries that are not addresses are ignored. Empty when unset. */
export function adminEmails(env: Pick<AdminEnv, 'ADMIN_EMAILS'>): Set<string> {
  const raw = typeof env.ADMIN_EMAILS === 'string' ? env.ADMIN_EMAILS : '';
  return new Set(raw.split(',').map(normaliseEmail).filter(isEmail));
}

const enc = new TextEncoder();
let cachedKey: { secret: string; key: Promise<CryptoKey> } | null = null;

/** The HMAC key, or null (config error) when ADMIN_SESSION_SECRET is unset or shorter than 32 bytes. */
function hmacKey(secret: string | undefined): Promise<CryptoKey> | null {
  if (typeof secret !== 'string' || enc.encode(secret).length < MIN_SECRET_BYTES) return null;
  if (cachedKey?.secret !== secret) {
    cachedKey = { secret, key: crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']) };
  }
  return cachedKey.key;
}

async function mac(key: CryptoKey, context: string, msg: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`${context}${msg}`)));
}

export interface AdminConfig { emails: Set<string>; key: CryptoKey }

/** Null (and one log line naming what is missing, never a value) when the admin area cannot run. */
export async function adminConfig(env: AdminEnv): Promise<AdminConfig | null> {
  const emails = adminEmails(env);
  const key = hmacKey(env.ADMIN_SESSION_SECRET);
  const missing = [
    ...(emails.size ? [] : ['ADMIN_EMAILS']),
    ...(key ? [] : [`ADMIN_SESSION_SECRET (at least ${MIN_SECRET_BYTES} bytes)`]),
    ...(env.DB ? [] : ['DB binding']),
  ];
  if (missing.length) {
    logLine({ outcome: 'config_error', missing });
    return null;
  }
  return { emails, key: await key! };
}

// ---------------------------------------------------------------- codes

/** Six digits from the CSPRNG, uniform (rejection sampling: no modulo bias). */
export function generateCode(): string {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / 1_000_000) * 1_000_000;
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return String(buf[0] % 1_000_000).padStart(6, '0');
  }
}

/** Hex HMAC of the code bound to the address: a leaked table row cannot be brute-forced without the secret. */
export async function hashCode(key: CryptoKey, email: string, code: string): Promise<string> {
  return [...(await mac(key, 'epmusic-manage-code.v1.', `${email}\n${code}`))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const hexBytes = (h: string) => new Uint8Array((h.match(/../g) ?? []).map((x) => parseInt(x, 16)));

// ---------------------------------------------------------------- session tokens

export async function signSession(key: CryptoKey, s: AdminSession): Promise<string> {
  const payload = b64urlEncode(enc.encode(JSON.stringify({ sid: s.sid, email: s.email, iat: s.iat, exp: s.exp })));
  return `v1.${payload}.${b64urlEncode(await mac(key, 'epmusic-manage-session.v1.', payload))}`;
}

/** The token's claims when its signature is right and it is current; else null. No database access. */
export async function verifySessionToken(key: CryptoKey, token: string | null, nowSeconds: number): Promise<AdminSession | null> {
  if (!token || token.length > MAX_TOKEN_LENGTH) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1' || !parts[1]) return null;
  const sig = b64urlDecode(parts[2]);
  if (!sig || sig.length !== 32) return null;
  if (!timingSafeEqual(await mac(key, 'epmusic-manage-session.v1.', parts[1]), sig)) return null;
  const raw = b64urlDecode(parts[1]);
  if (!raw) return null;
  let v: unknown;
  try { v = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)); } catch { return null; }
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (typeof o.sid !== 'string' || !/^[A-Za-z0-9_-]{22,64}$/.test(o.sid)) return null;
  if (typeof o.email !== 'string' || !isEmail(o.email)) return null;
  if (!Number.isInteger(o.iat) || !Number.isInteger(o.exp)) return null;
  const iat = o.iat as number;
  const exp = o.exp as number;
  if (iat > nowSeconds + CLOCK_SKEW_SECONDS || nowSeconds >= exp || exp - iat > TRUSTED_SESSION_TTL_SECONDS) return null;
  return { sid: o.sid, email: o.email, iat, exp };
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('cookie');
  if (!header) return null;
  let found: string | null = null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() !== name) continue;
    if (found !== null) return null; // two cookies of the same name: refuse rather than guess
    found = part.slice(i + 1).trim();
  }
  return found;
}

export const sessionCookie = (token: string, maxAge: number = SESSION_TTL_SECONDS) =>
  `${COOKIE_NAME}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
export const clearedCookie = () => `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;

// ---------------------------------------------------------------- request checks

/**
 * CSRF guard for state-changing requests: an Origin header that is this request's origin or
 * SITE_URL's, and no Sec-Fetch-Site other than same-origin. A missing Origin is refused (every
 * browser sends one on a POST).
 */
export function sameOrigin(request: Request, env: Pick<AdminEnv, 'SITE_URL'>): boolean {
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') return false;
  const origin = request.headers.get('origin');
  if (!origin) return false;
  const allowed = new Set([new URL(request.url).origin]);
  try { allowed.add(new URL(siteOrigin(env)).origin); } catch { /* SITE_URL unset: the request origin only */ }
  return allowed.has(origin);
}

/** The media type of the request without parameters, lower-cased. */
export const mediaType = (request: Request) => (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();

/** Reads a small JSON object body. A string is the error message for a 400 (or 413). */
export async function readJson(request: Request, maxBytes = MAX_JSON_BYTES): Promise<Record<string, unknown> | { tooLarge: true } | string> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) return { tooLarge: true };
  const raw = await request.text();
  if (enc.encode(raw).length > maxBytes) return { tooLarge: true };
  let v: unknown;
  try { v = JSON.parse(raw || '{}'); } catch { return 'Body must be JSON.'; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return 'Body must be a JSON object.';
  return v as Record<string, unknown>;
}

/**
 * The checks every state-changing route shares, in order: same origin (403), Content-Type in
 * `types` (415). Returns a Response to send, or null to go on.
 */
export function guardWrite(request: Request, env: AdminEnv, types: readonly string[] = ['application/json']): Response | null {
  if (!sameOrigin(request, env)) {
    logLine({ outcome: 'cross_origin_refused', path: new URL(request.url).pathname });
    return fail('forbidden', MANAGE_TEXT.forbidden, 403);
  }
  if (!types.includes(mediaType(request))) return fail('unsupported_type', MANAGE_TEXT.unsupportedType, 415);
  return null;
}

// ---------------------------------------------------------------- audit

export const AUDIT_ACTIONS = [
  'sign-in-code-sent', 'sign-in-code-failed', 'sign-in-refused', 'sign-in', 'sign-in-failed', 'sign-out', 'session-refused',
  'upload-start', 'upload', 'replace', 'upload-abort', 'delete', 'download', 'order-resend',
  // C-21, the feedback loop: Elisa's decisions and replies, every status email, and GitHub webhook deliveries that
  // changed labels (the detail starts "delivery <id>" so a redelivery is recognised and not acted on twice).
  'report-decision', 'report-reply', 'status-email', 'github-webhook',
  // C-22: a report filed from the /manage/ report assistant.
  'report-assistant',
  // Passkeys: one added or removed from the /manage/ page, and a passkey sign-in that was refused.
  'passkey-added', 'passkey-removed', 'passkey-sign-in-failed',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** One audit row. Best effort: a D1 failure is logged and never stops the action it describes. */
export async function audit(db: D1Database, email: string, action: AuditAction, detail: string | null, now: Date = new Date()): Promise<void> {
  try {
    await db.prepare('INSERT INTO admin_audit (at, email, action, detail) VALUES (?, ?, ?, ?)')
      .bind(now.toISOString(), email.slice(0, 254), action, detail === null ? null : detail.slice(0, 1000)).run();
  } catch (e) {
    logLine({ outcome: 'audit_failed', action, error: (e as Error).message });
  }
}

export interface AuditRow { id: number; at: string; email: string; action: string; detail: string | null }
export async function latestAudit(db: D1Database, limit = 100): Promise<AuditRow[]> {
  const r = await db.prepare('SELECT id, at, email, action, detail FROM admin_audit ORDER BY id DESC LIMIT ?').bind(limit).all<AuditRow>();
  return r.results;
}

// ---------------------------------------------------------------- session check

export type SessionCheck = { ok: true; session: AdminSession; config: AdminConfig } | { ok: false; response: Response };

/**
 * A valid session for every protected route: config (503), cookie signature and expiry, a live
 * session row with the same address, and the address still in ADMIN_EMAILS (else 401 and the
 * session is ended on the server).
 */
export async function requireSession(request: Request, env: AdminEnv, now: Date = new Date()): Promise<SessionCheck> {
  const config = await adminConfig(env);
  if (!config) return { ok: false, response: notConfigured() };
  const deny = (reason: string) => {
    logLine({ outcome: 'unauthenticated', reason, path: new URL(request.url).pathname });
    return { ok: false as const, response: fail('unauthenticated', MANAGE_TEXT.unauthenticated, 401, { 'set-cookie': clearedCookie() }) };
  };
  const claims = await verifySessionToken(config.key, readCookie(request, COOKIE_NAME), Math.floor(now.getTime() / 1000));
  if (!claims) return deny('no_valid_cookie');
  const row = await env.DB.prepare('SELECT email, expires_at, revoked_at FROM admin_sessions WHERE sid = ?')
    .bind(claims.sid).first<{ email: string; expires_at: string; revoked_at: string | null }>();
  if (!row || row.revoked_at || row.email !== claims.email || Date.parse(row.expires_at) <= now.getTime()) return deny('session_ended');
  if (!config.emails.has(claims.email)) {
    await env.DB.prepare('UPDATE admin_sessions SET revoked_at = ? WHERE sid = ? AND revoked_at IS NULL').bind(now.toISOString(), claims.sid).run();
    await audit(env.DB, claims.email, 'session-refused', 'address no longer in ADMIN_EMAILS', now);
    return deny('address_not_allowed');
  }
  return { ok: true, session: claims, config };
}

/**
 * The signed-in admin's address for a request outside /api/manage/ (C-21: /api/report records it), or null.
 * Quiet: no cookie means no work and no log line; a cookie that fails any check of requireSession gives null.
 */
export async function sessionEmail(request: Request, env: AdminEnv, now: Date = new Date()): Promise<string | null> {
  if (!readCookie(request, COOKIE_NAME)) return null;
  if (!env.DB || adminEmails(env).size === 0 || !hmacKey(env.ADMIN_SESSION_SECRET)) return null;
  const s = await requireSession(request, env, now);
  return s.ok ? s.session.email : null;
}

// ---------------------------------------------------------------- handlers

const hashKey = (kind: string, v: string) => sha256Hex(`manage:${kind}:${v}`);

/** POST /api/manage/login */
export async function handleLogin(request: Request, env: AdminEnv, deps: AuthDeps = {}): Promise<Response> {
  if (request.method !== 'POST') return fail('method', MANAGE_TEXT.method, 405, { allow: 'POST' });
  const config = await adminConfig(env);
  const resendKey = typeof env.RESEND_API_KEY === 'string' ? env.RESEND_API_KEY.trim() : '';
  if (!config || !env.TURNSTILE_SECRET_KEY || !resendKey) {
    if (config) logLine({ outcome: 'config_error', missing: [...(env.TURNSTILE_SECRET_KEY ? [] : ['TURNSTILE_SECRET_KEY']), ...(resendKey ? [] : ['RESEND_API_KEY'])] });
    return notConfigured();
  }
  const guard = guardWrite(request, env);
  if (guard) return guard;
  const body = await readJson(request);
  if (typeof body === 'string') return fail('bad_request', body, 400);
  if ('tooLarge' in body) return fail('too_large', MANAGE_TEXT.badRequest, 413);

  const f = deps.fetch ?? globalThis.fetch;
  const now = deps.now?.() ?? new Date();
  const ip = request.headers.get('cf-connecting-ip');
  const ts = await verifyTurnstile(env.TURNSTILE_SECRET_KEY, body['cf-turnstile-response'], ip, f, turnstileUrl(env, TURNSTILE_VERIFY_URL));
  if (ts === 'failed') return fail('verification', MANAGE_TEXT.verification, 400);
  if (ts === 'unavailable') return fail('verification_unavailable', MANAGE_TEXT.verificationDown, 503);

  const email = normaliseEmail(body.email);
  if (!isEmail(email)) return fail('invalid_email', MANAGE_TEXT.invalidEmail, 400);

  // The same limits for every address, allowed or not, so a 429 says nothing about the allowlist.
  const emailHash = await hashKey('login-email', email);
  const ipHash = await hashKey('login-ip', ip ?? 'unknown');
  const limited = await isLimited(env.DB, 'manage-login', [emailHash], LIMITS.loginPerEmailHour, 3600)
    || await isLimited(env.DB, 'manage-login', [emailHash], LIMITS.loginPerEmailDay, 86400)
    || await isLimited(env.DB, 'manage-login', [ipHash], LIMITS.loginPerIpHour, 3600);
  if (limited) return fail('rate_limited', MANAGE_TEXT.tooMany, 429, { 'retry-after': '3600' });
  await recordHits(env.DB, 'manage-login', [emailHash, ipHash]);

  // Both branches do their work after the answer when waitUntil exists, so neither is measurably slower.
  const work = config.emails.has(email)
    ? sendCode(env, config, email, now, deps)
    : audit(env.DB, email, 'sign-in-refused', 'address not in ADMIN_EMAILS', now);
  if (deps.waitUntil) deps.waitUntil(work);
  else await work;
  return json({ ok: true, message: MANAGE_TEXT.codeSent });
}

/** Stores a fresh code (replacing any earlier one) and emails it. Never throws; failures are logged and audited. */
async function sendCode(env: AdminEnv, config: AdminConfig, email: string, now: Date, deps: AuthDeps): Promise<void> {
  try {
    const code = generateCode();
    const hash = await hashCode(config.key, email, code);
    await env.DB.prepare(
      `INSERT INTO admin_login_codes (email, code_hash, created_at, expires_at, attempts, used_at) VALUES (?, ?, ?, ?, 0, NULL)
       ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, created_at = excluded.created_at,
         expires_at = excluded.expires_at, attempts = 0, used_at = NULL`,
    ).bind(email, hash, now.toISOString(), new Date(now.getTime() + CODE_TTL_SECONDS * 1000).toISOString()).run();
    const catalogue = deps.catalogue ?? getCatalogue();
    const mail = renderBlocks([
      { t: 'p', text: CODE_EMAIL.body.replace('{code}', code) },
      { t: 'p', text: CODE_EMAIL.ignore },
    ]);
    await sendEmail(env, { to: email, subject: CODE_EMAIL.subject, html: mail.html, text: mail.text, replyTo: emailSettingsOf(catalogue).contactEmail || undefined },
      { idempotencyKey: `manage-code:${crypto.randomUUID()}`, fetch: deps.fetch });
    await audit(env.DB, email, 'sign-in-code-sent', null, now);
    logLine({ outcome: 'code_sent' });
  } catch (e) {
    logLine({ outcome: 'code_send_failed', error: (e as Error).message });
    await audit(env.DB, email, 'sign-in-code-failed', 'the code could not be stored or emailed', now);
  }
}

/** POST /api/manage/verify */
export async function handleVerify(request: Request, env: AdminEnv, deps: AuthDeps = {}): Promise<Response> {
  if (request.method !== 'POST') return fail('method', MANAGE_TEXT.method, 405, { allow: 'POST' });
  const config = await adminConfig(env);
  if (!config) return notConfigured();
  const guard = guardWrite(request, env);
  if (guard) return guard;
  const body = await readJson(request);
  if (typeof body === 'string') return fail('bad_request', body, 400);
  if ('tooLarge' in body) return fail('too_large', MANAGE_TEXT.badRequest, 413);
  const now = deps.now?.() ?? new Date();

  const ipHash = await hashKey('verify-ip', request.headers.get('cf-connecting-ip') ?? 'unknown');
  if (await isLimited(env.DB, 'manage-verify', [ipHash], LIMITS.verifyPerIpHour, 3600)) {
    return fail('rate_limited', MANAGE_TEXT.tooMany, 429, { 'retry-after': '3600' });
  }
  await recordHits(env.DB, 'manage-verify', [ipHash]);

  const email = normaliseEmail(body.email);
  const code = typeof body.code === 'string' ? body.code.replace(/\s+/g, '') : '';
  const invalid = () => fail('invalid_code', MANAGE_TEXT.invalidCode, 401);
  if (!isEmail(email)) return fail('invalid_email', MANAGE_TEXT.invalidEmail, 400);
  if (!/^\d{6}$/.test(code)) return invalid();
  if (!config.emails.has(email)) {
    await audit(env.DB, email, 'sign-in-failed', 'address not in ADMIN_EMAILS', now);
    return invalid();
  }
  const wrongHash = await hashKey('wrong-email', email);
  if (await isLimited(env.DB, 'manage-wrong-code', [wrongHash], LIMITS.wrongCodesPerEmailDay, 86400)) {
    await audit(env.DB, email, 'sign-in-failed', 'too many wrong codes today', now);
    return fail('rate_limited', MANAGE_TEXT.tooMany, 429, { 'retry-after': '3600' });
  }

  // Count the attempt before comparing, atomically, so parallel guesses cannot exceed the limit.
  const row = await env.DB.prepare(
    `UPDATE admin_login_codes SET attempts = attempts + 1
     WHERE email = ? AND used_at IS NULL AND expires_at > ? AND attempts < ?
     RETURNING code_hash, attempts`,
  ).bind(email, now.toISOString(), MAX_CODE_ATTEMPTS).first<{ code_hash: string; attempts: number }>();
  if (!row) {
    await audit(env.DB, email, 'sign-in-failed', 'no live code (expired, used, replaced or too many attempts)', now);
    return invalid();
  }
  const given = await hashCode(config.key, email, code);
  if (!timingSafeEqual(hexBytes(given), hexBytes(row.code_hash))) {
    await recordHits(env.DB, 'manage-wrong-code', [wrongHash]);
    const dead = row.attempts >= MAX_CODE_ATTEMPTS;
    await audit(env.DB, email, 'sign-in-failed', `wrong code (attempt ${row.attempts} of ${MAX_CODE_ATTEMPTS}${dead ? ', the code is now dead' : ''})`, now);
    return invalid();
  }
  // Single use: only one request can flip used_at.
  const used = await env.DB.prepare('UPDATE admin_login_codes SET used_at = ? WHERE email = ? AND used_at IS NULL AND code_hash = ?')
    .bind(now.toISOString(), email, row.code_hash).run();
  if ((used.meta.changes ?? 0) !== 1) {
    await audit(env.DB, email, 'sign-in-failed', 'code already used', now);
    return invalid();
  }

  const trust = body.trust === true;
  await audit(env.DB, email, 'sign-in', trust ? 'trusted device (30 days)' : null, now);
  logLine({ outcome: 'signed_in', trusted: trust });
  return startSession(env, config, email, now, trust ? TRUSTED_SESSION_TTL_SECONDS : SESSION_TTL_SECONDS);
}

/** Creates the session row and answers 200 with the cookie. Shared by the emailed code and passkey sign-ins. */
export async function startSession(env: AdminEnv, config: AdminConfig, email: string, now: Date, ttlSeconds: number): Promise<Response> {
  const sidBytes = new Uint8Array(16);
  crypto.getRandomValues(sidBytes);
  const iat = Math.floor(now.getTime() / 1000);
  const session: AdminSession = { sid: b64urlEncode(sidBytes), email, iat, exp: iat + ttlSeconds };
  await env.DB.prepare('INSERT INTO admin_sessions (sid, email, created_at, expires_at, revoked_at) VALUES (?, ?, ?, ?, NULL)')
    .bind(session.sid, email, now.toISOString(), new Date(session.exp * 1000).toISOString()).run();
  return json({ ok: true, message: MANAGE_TEXT.signedIn, email, expiresAt: new Date(session.exp * 1000).toISOString() }, 200,
    { 'set-cookie': sessionCookie(await signSession(config.key, session), ttlSeconds) });
}

/** POST /api/manage/logout: always clears the cookie; ends the session row when the cookie is valid. */
export async function handleLogout(request: Request, env: AdminEnv, deps: AuthDeps = {}): Promise<Response> {
  if (request.method !== 'POST') return fail('method', MANAGE_TEXT.method, 405, { allow: 'POST' });
  const config = await adminConfig(env);
  if (!config) return notConfigured();
  const guard = guardWrite(request, env);
  if (guard) return guard;
  const now = deps.now?.() ?? new Date();
  const claims = await verifySessionToken(config.key, readCookie(request, COOKIE_NAME), Math.floor(now.getTime() / 1000));
  if (claims) {
    const r = await env.DB.prepare('UPDATE admin_sessions SET revoked_at = ? WHERE sid = ? AND revoked_at IS NULL').bind(now.toISOString(), claims.sid).run();
    if ((r.meta.changes ?? 0) > 0) await audit(env.DB, claims.email, 'sign-out', null, now);
  }
  return json({ ok: true, message: MANAGE_TEXT.signedOut }, 200, { 'set-cookie': clearedCookie() });
}
