// HTTP layer for /api/contact (C-09). Order of operations:
//   1. config check (Turnstile secret)                      -> 500
//   2. read body; honeypot filled -> pretend success, send nothing
//   3. Turnstile                                            -> 400 failed, 503 unreachable
//   4. validate fields and length caps                      -> 400
//   5. rate limit per IP and per email (D1 counter only)    -> 429
//   6. email the owner, reply_to = the sender               -> 502 on failure
// fetch callers (Accept: application/json) get JSON; plain form posts get a 303 back to the page they came from
// (same-origin referrers only) with ?sent=1 or ?error=1. Nothing is stored except the hashed rate-limit counter.
import { getCatalogue, type Catalogue } from './catalogue';
import { CheckoutInputError } from './checkout';
import { readBody } from './checkout-handler';
import type { D1Database } from './db';
import { emailSettingsOf, fill, renderBlocks, sendEmail, type Block, type EmailEnv } from './email';
import { isLimited, recordHits, sha256Hex } from './rate-limit';
import { TURNSTILE_VERIFY_URL, verifyTurnstile } from './turnstile';
import { turnstileUrl } from './test-overrides';

export interface ContactEnv extends EmailEnv {
  DB: D1Database;
  TURNSTILE_SECRET_KEY?: string;
  OWNER_EMAIL?: string;
  SITE_URL?: string;
  /** Test-only override, guarded in test-overrides.ts. */
  TURNSTILE_VERIFY_URL?: string;
}

export interface ContactDeps {
  catalogue?: Catalogue;
  /** One fetch for Turnstile and Resend. Tests inject a mock. */
  fetch?: typeof fetch;
}

export const DEFAULT_SUBJECT = 'Website enquiry: {subject}';
export const FALLBACK_PATH = '/contact-8';
export const HONEYPOT_FIELD = 'website';
export const RATE_SCOPE = 'contact';
export const MAX_PER_HOUR = 3;
export const LIMITS = { name: 200, school: 200, email: 254, subject: 200, message: 5000, performances: 10 } as const;
/** Labels in the owner's notification (an internal email, not site copy). */
export const CONTACT_LABELS = { name: 'Name', school: 'School', email: 'Email', subject: 'Subject', performances: 'Performances', message: 'Message', intro: 'New enquiry from the website contact form. Reply to this email to answer the sender.' } as const;

export interface ContactInput { name: string; school: string; email: string; subject: string; performances: string; message: string }
export class ContactInputError extends Error {}

const EMAIL_RE = /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[^\s@<>(),;:"\\]+$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

function field(raw: Record<string, unknown>, key: keyof typeof LIMITS, required: boolean, multiline = false): string {
  const v = raw[key];
  if (v === undefined || v === null || v === '') {
    if (required) throw new ContactInputError(`${key} is required`);
    return '';
  }
  if (typeof v !== 'string' && typeof v !== 'number') throw new ContactInputError(`${key} is not valid`);
  const s = String(v).trim();
  if (!s && required) throw new ContactInputError(`${key} is required`);
  if (s.length > LIMITS[key]) throw new ContactInputError(`${key} is too long`);
  if (CONTROL.test(s) || (!multiline && /[\r\n]/.test(s))) throw new ContactInputError(`${key} is not valid`);
  return s;
}

export function validateContact(raw: Record<string, unknown>): ContactInput {
  const input: ContactInput = {
    name: field(raw, 'name', true),
    school: field(raw, 'school', false),
    email: field(raw, 'email', true),
    subject: field(raw, 'subject', true),
    performances: field(raw, 'performances', false),
    message: field(raw, 'message', true, true),
  };
  if (!EMAIL_RE.test(input.email)) throw new ContactInputError('email is not valid');
  if (input.performances && !/^\d{1,10}$/.test(input.performances)) throw new ContactInputError('performances is not valid');
  return input;
}

/** Path to send a no-JS visitor back to: the same-origin referrer's path, else the contact page. */
export function returnPath(request: Request, siteUrl?: string): string {
  const ref = request.headers.get('referer');
  if (ref) {
    try {
      const u = new URL(ref);
      const origins = new Set([new URL(request.url).origin]);
      if (siteUrl) { try { origins.add(new URL(siteUrl).origin); } catch { /* ignore a bad SITE_URL */ } }
      if (origins.has(u.origin) && u.pathname.startsWith('/') && !u.pathname.startsWith('//')) return u.pathname;
    } catch { /* fall through */ }
  }
  return FALLBACK_PATH;
}

export function ownerEmailFor(i: ContactInput, c: Pick<Catalogue, 'contactForm'>) {
  const template = c.contactForm?.subject?.trim() || DEFAULT_SUBJECT;
  const rows: [string, string][] = [[CONTACT_LABELS.name, i.name]];
  if (i.school) rows.push([CONTACT_LABELS.school, i.school]);
  rows.push([CONTACT_LABELS.email, i.email], [CONTACT_LABELS.subject, i.subject]);
  if (i.performances) rows.push([CONTACT_LABELS.performances, i.performances]);
  const blocks: Block[] = [
    { t: 'p', text: CONTACT_LABELS.intro }, { t: 'kv', rows },
    { t: 'p', text: `${CONTACT_LABELS.message}:` }, { t: 'p', text: i.message },
  ];
  return { subject: fill(template, { subject: i.subject, name: i.name, school: i.school }), ...renderBlocks(blocks) };
}

const text = (body: string, status: number) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });

export async function handleContact(request: Request, env: ContactEnv, deps: ContactDeps = {}): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response('Method not allowed', { status: 405, headers: { allow: 'POST', 'content-type': 'text/plain; charset=utf-8' } });
  }
  const f = deps.fetch ?? globalThis.fetch;
  const wantsJson = (request.headers.get('content-type') ?? '').includes('application/json')
    || (request.headers.get('accept') ?? '').includes('application/json');
  const back = (flag: 'sent' | 'error') =>
    new Response(null, { status: 303, headers: { location: `${returnPath(request, env.SITE_URL)}?${flag}=1` } });
  const ok = () => wantsJson
    ? new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json' } })
    : back('sent');
  const fail = (message: string, status: number, headers: Record<string, string> = {}) =>
    wantsJson ? new Response(JSON.stringify({ ok: false, error: message }), { status, headers: { 'content-type': 'application/json', ...headers } })
      : back('error');

  if (!env.TURNSTILE_SECRET_KEY) {
    console.error('[contact] TURNSTILE_SECRET_KEY is not set');
    return fail('The contact form is not available right now. Please call or email us instead.', 500);
  }

  try {
    const raw = await readBody(request);
    // Honeypot: real visitors never see this field. Pretend success so bots learn nothing.
    if (typeof raw[HONEYPOT_FIELD] === 'string' && raw[HONEYPOT_FIELD].trim() !== '') return ok();

    const ip = request.headers.get('cf-connecting-ip');
    const ts = await verifyTurnstile(env.TURNSTILE_SECRET_KEY, raw['cf-turnstile-response'], ip, f, turnstileUrl(env, TURNSTILE_VERIFY_URL));
    if (ts === 'failed') return fail('Verification failed. Please try again.', 400);
    if (ts === 'unavailable') return fail('Verification is not available right now. Please try again.', 503);

    const input = validateContact(raw);

    const hashes = [await sha256Hex(`email:${input.email.toLowerCase()}`), await sha256Hex(`ip:${ip ?? 'unknown'}`)];
    if (await isLimited(env.DB, RATE_SCOPE, hashes, MAX_PER_HOUR, 3600)) {
      return fail('Too many messages. Please try again later, or call or email us instead.', 429, { 'retry-after': '3600' });
    }
    await recordHits(env.DB, RATE_SCOPE, hashes);

    const catalogue = deps.catalogue ?? getCatalogue();
    const to = env.OWNER_EMAIL?.trim() || emailSettingsOf(catalogue).contactEmail;
    try {
      await sendEmail(env, { to, ...ownerEmailFor(input, catalogue), replyTo: input.email },
        { idempotencyKey: `contact_${crypto.randomUUID()}`, fetch: f });
    } catch (e) {
      console.error('[contact] owner email failed', (e as Error).message);
      return fail('Sorry, your message could not be sent. Please call or email us instead.', 502);
    }
    return ok();
  } catch (e) {
    if (e instanceof ContactInputError || e instanceof CheckoutInputError) return fail(e.message, 400);
    console.error('[contact] failed', (e as Error).message);
    return fail('Sorry, your message could not be sent. Please call or email us instead.', 500);
  }
}
