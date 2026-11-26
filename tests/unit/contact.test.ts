import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import type { Catalogue } from '../../src/lib/catalogue';
import { handleContact, MAX_PER_HOUR, type ContactEnv } from '../../src/lib/contact-handler';
import type { D1Database } from '../../src/lib/db';
import { kitFormAttrs } from '../../src/lib/kit';
import { TURNSTILE_VERIFY_URL } from '../../src/lib/turnstile';
import { resetDb } from './helpers/d1';

vi.mock('../../src/lib/catalogue', () => ({ getCatalogue: () => { throw new Error('use deps.catalogue'); } }));

const base = buildCatalogue(resolve(__dirname, '../..')) as Catalogue;
const catalogue = (subject?: string): Catalogue => ({ ...base, contactEmail: 'settings-owner@example.test', contactForm: { subject } }) as Catalogue;

let db: D1Database;
let dispose: () => Promise<void>;
beforeAll(async () => {
  const proxy = await getPlatformProxy<{ DB: any }>({ persist: false });
  db = proxy.env.DB;
  dispose = proxy.dispose;
}, 60000);
afterAll(async () => { await dispose?.(); });

let calls: { url: string; body: string }[] = [];
let turnstile: 'ok' | 'failed' | 'down' = 'ok';
let resendOk = true;
const sent = () => calls.filter((c) => c.url === 'https://api.resend.com/emails')
  .map((c) => JSON.parse(c.body) as { to: string[]; subject: string; html: string; text: string; reply_to?: string });
const mockFetch = (async (url: any, init: any = {}) => {
  const u = String(url);
  calls.push({ url: u, body: typeof init.body === 'string' ? init.body : init.body?.toString() ?? '' });
  if (u === TURNSTILE_VERIFY_URL) {
    if (turnstile === 'down') throw new Error('network');
    return new Response(JSON.stringify({ success: turnstile === 'ok' }));
  }
  if (u === 'https://api.resend.com/emails') return resendOk ? new Response(JSON.stringify({ id: 'em_1' })) : new Response('no', { status: 500 });
  throw new Error(`unexpected fetch ${u}`);
}) as typeof fetch;

const env = (over: Partial<ContactEnv> = {}): ContactEnv =>
  ({ DB: db, TURNSTILE_SECRET_KEY: 'secret', RESEND_API_KEY: 're_test', OWNER_EMAIL: 'owner@example.test', ...over });

const valid = { name: 'A Teacher', school: 'Test PS', email: 'teacher@example.test', subject: 'Hello <b>there</b>', message: 'Is it "available" & cheap?', 'cf-turnstile-response': 'tok' };
const post = (fields: Record<string, string>, headers: Record<string, string> = {}, json = false) =>
  new Request('https://www.example.test/api/contact', {
    method: 'POST',
    headers: { 'cf-connecting-ip': '203.0.113.5', ...(json ? { 'content-type': 'application/json' } : {}), ...headers },
    body: json ? JSON.stringify(fields) : new URLSearchParams(fields),
  });
const run = (req: Request, e = env(), cat = catalogue()) => handleContact(req, e, { catalogue: cat, fetch: mockFetch });
const ajax = { accept: 'application/json' };

beforeEach(async () => {
  await resetDb(db);
  calls = []; turnstile = 'ok'; resendOk = true;
});

describe('POST /api/contact', () => {
  it('sends one owner email with reply_to and escaped values', async () => {
    const res = await run(post(valid, ajax));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const [m, ...rest] = sent();
    expect(rest).toEqual([]);
    expect(m.to).toEqual(['owner@example.test']);
    expect(m.reply_to).toBe('teacher@example.test');
    expect(m.subject).toBe('Website enquiry: Hello <b>there</b>');
    expect(m.html).toContain('Hello &lt;b&gt;there&lt;/b&gt;');
    expect(m.html).toContain('Is it &quot;available&quot; &amp; cheap?');
    expect(m.html).not.toContain('<b>there</b>');
  });

  it('accepts JSON, uses the settings subject template and falls back to the settings owner address', async () => {
    const res = await run(post({ ...valid, subject: 'Quote' }, {}, true), env({ OWNER_EMAIL: '' }), catalogue('Enquiry from {name}: {subject}'));
    expect(res.status).toBe(200);
    expect(sent()[0].to).toEqual(['settings-owner@example.test']);
    expect(sent()[0].subject).toBe('Enquiry from A Teacher: Quote');
  });

  it('a Turnstile failure gives 400 and no email', async () => {
    turnstile = 'failed';
    expect((await run(post(valid, ajax))).status).toBe(400);
    expect(sent()).toHaveLength(0);
  });

  it('a missing token gives 400 and an unreachable Turnstile gives 503', async () => {
    const { 'cf-turnstile-response': _t, ...noToken } = valid;
    expect((await run(post(noToken, ajax))).status).toBe(400);
    turnstile = 'down';
    expect((await run(post(valid, ajax))).status).toBe(503);
    expect(sent()).toHaveLength(0);
  });

  it('the honeypot gives 200 and no email', async () => {
    const res = await run(post({ ...valid, website: 'http://spam.example' }, ajax));
    expect(res.status).toBe(200);
    expect(sent()).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  it('rate limits per email and per IP with 429', async () => {
    for (let i = 0; i < MAX_PER_HOUR; i++) expect((await run(post(valid, { ...ajax, 'cf-connecting-ip': `198.51.100.${i}` }))).status).toBe(200);
    // same email, new IP
    expect((await run(post(valid, { ...ajax, 'cf-connecting-ip': '198.51.100.99' }))).status).toBe(429);
    expect(sent()).toHaveLength(MAX_PER_HOUR);
    await resetDb(db);
    // same IP, different emails
    for (let i = 0; i < MAX_PER_HOUR; i++) expect((await run(post({ ...valid, email: `t${i}@example.test` }, ajax))).status).toBe(200);
    expect((await run(post({ ...valid, email: 'other@example.test' }, ajax))).status).toBe(429);
  });

  it('an oversized or invalid field gives 400 and no email', async () => {
    for (const bad of [{ message: 'x'.repeat(5001) }, { name: 'x'.repeat(201) }, { email: 'not-an-email' }, { subject: 'a\r\nBcc: x@y.z' }, { name: '' }]) {
      expect((await run(post({ ...valid, ...bad }, ajax))).status, JSON.stringify(Object.keys(bad))).toBe(400);
    }
    expect(sent()).toHaveLength(0);
  });

  it('an email failure gives 502 with the call-or-email message', async () => {
    resendOk = false;
    const res = await run(post(valid, ajax));
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toMatch(/call or email/);
  });

  it('a no-JS post gets 303 back to the same-origin referrer with ?sent=1, and ?error=1 on failure', async () => {
    const res = await run(post(valid, { referer: 'https://www.example.test/contact-8?x=1#f' }));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/contact-8?sent=1');
    expect(sent()).toHaveLength(1);
    const home = await run(post({ ...valid, email: 'b@example.test' }, { referer: 'https://www.example.test/' }));
    expect(home.headers.get('location')).toBe('/?sent=1');
    turnstile = 'failed';
    const bad = await run(post(valid, { referer: 'https://www.example.test/contact-8' }));
    expect(bad.status).toBe(303);
    expect(bad.headers.get('location')).toBe('/contact-8?error=1');
    resendOk = false; turnstile = 'ok';
    const mailFail = await run(post({ ...valid, email: 'c@example.test' }, { referer: 'https://www.example.test/contact-8' }));
    expect(mailFail.headers.get('location')).toBe('/contact-8?error=1');
  });

  it('never reflects a foreign referrer', async () => {
    let n = 0;
    for (const referer of ['https://evil.example/phish', 'https://www.example.test.evil.example/x', 'javascript:alert(1)', 'not a url']) {
      n++;
      const res = await run(post({ ...valid, email: `r${n}@example.test` }, { referer, 'cf-connecting-ip': `192.0.2.${n}` }));
      expect(res.status).toBe(303);
      expect(res.headers.get('location')).toBe('/contact-8?sent=1');
    }
  });

  it('refuses other methods and a missing Turnstile secret', async () => {
    expect((await handleContact(new Request('https://www.example.test/api/contact'), env(), { fetch: mockFetch })).status).toBe(405);
    expect((await run(post(valid, ajax), env({ TURNSTILE_SECRET_KEY: '' }))).status).toBe(500);
    expect(sent()).toHaveLength(0);
  });
});

describe('Kit signup form attributes', () => {
  it('is pending and posts nowhere while kitFormId is empty', () => {
    for (const id of ['', '  ', null, undefined, 'bad id/../x']) {
      const k = kitFormAttrs(id as string);
      expect(k.pending).toBe(true);
      expect(k.action).toBeUndefined();
    }
  });
  it('posts to Kit with email_address once the form id is set', () => {
    expect(kitFormAttrs('1234567')).toMatchObject({ pending: false, action: 'https://app.kit.com/forms/1234567/subscriptions', method: 'post', emailField: 'email_address' });
  });
});
