// C-16: email-code sign-in, the session cookie and the gate in front of every /api/manage/* route.
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import {
  adminEmails, COOKIE_NAME, generateCode, LIMITS, MANAGE_TEXT, MAX_CODE_ATTEMPTS, SESSION_TTL_SECONDS, signSession, verifySessionToken,
} from '../../src/lib/admin-auth';
import type { Catalogue } from '../../src/lib/catalogue';
import { b64urlDecode } from '../../src/lib/links';
import type { ManageDeps } from '../../src/lib/manage-handler';
import { resetDb } from './helpers/d1';
import { ADMIN, baseEnv, call, codeIn, cookieFrom, freshIp, mailbox, OWNER, SECRET, signIn, SITE, startHarness, type Harness } from './helpers/manage';

vi.mock('../../src/lib/catalogue', () => ({ getCatalogue: () => { throw new Error('use deps.catalogue'); } }));
const catalogue = buildCatalogue(resolve(__dirname, '../..')) as Catalogue;

let h: Harness;
beforeAll(async () => { h = await startHarness(); }, 60000);
afterAll(async () => { await h?.dispose(); });

let box: ReturnType<typeof mailbox>;
let deps: ManageDeps & { mails: ReturnType<typeof mailbox>['mails'] };
let logs: string[];
beforeEach(async () => {
  await resetDb(h.db);
  box = mailbox();
  deps = { fetch: box.fetch, catalogue, mails: box.mails };
  logs = [];
  vi.spyOn(console, 'log').mockImplementation((l: unknown) => { logs.push(String(l)); });
});

const env = (over = {}) => baseEnv(h, over);
const login = (email: string, o: { ip?: string; token?: string } = {}) =>
  call(env(), deps, 'login', { body: { email, 'cf-turnstile-response': o.token ?? 'tok' }, ip: o.ip ?? freshIp() });
const verify = (email: string, code: string, o: { ip?: string; now?: Date } = {}) =>
  call(env(), { ...deps, now: o.now ? () => o.now! : undefined }, 'verify', { body: { email, code }, ip: o.ip ?? freshIp() });
const lastCode = (email = ADMIN) => codeIn([...box.mails].reverse().find((m) => m.to[0] === email)!)!;
const auditRows = async () => (await h.db.prepare('SELECT email, action, detail FROM admin_audit ORDER BY id').all<{ email: string; action: string; detail: string | null }>()).results;

const PROTECTED: [string, string][] = [
  ['GET', 'session'], ['GET', 'audit'], ['GET', 'files'], ['GET', 'files/download?bucket=deliverables&key=products/x/a.pdf'],
  ['POST', 'files/upload/start'], ['POST', 'files/upload/part?uploadId=x&partNumber=1'], ['POST', 'files/upload/complete'],
  ['POST', 'files/upload/abort'], ['POST', 'files/delete'], ['GET', 'orders'], ['GET', 'orders/ord_1'], ['POST', 'orders/ord_1/resend'],
  ['GET', 'no-such-route'],
];

describe('configuration fails closed', () => {
  const cases: [string, Record<string, unknown>][] = [
    ['ADMIN_EMAILS unset', { ADMIN_EMAILS: undefined }],
    ['ADMIN_EMAILS with no valid address', { ADMIN_EMAILS: ' , not-an-address' }],
    ['ADMIN_SESSION_SECRET unset', { ADMIN_SESSION_SECRET: undefined }],
    ['ADMIN_SESSION_SECRET too short', { ADMIN_SESSION_SECRET: 'short-secret' }],
  ];
  for (const [name, over] of cases) {
    it(`${name}: every route answers 503 and logs what is missing (never a value)`, async () => {
      for (const [method, path] of [['POST', 'login'], ['POST', 'verify'], ['POST', 'logout'], ...PROTECTED] as [string, string][]) {
        const res = await call(env(over), deps, path, { method, body: method === 'POST' ? { email: ADMIN } : undefined });
        expect(res.status, `${method} ${path}`).toBe(503);
        expect(await res.json()).toEqual({ ok: false, error: 'not_configured', message: MANAGE_TEXT.notConfigured });
      }
      expect(logs.some((l) => l.includes('config_error') && l.includes('missing'))).toBe(true);
      expect(logs.join('\n')).not.toContain(SECRET);
      expect(box.mails).toHaveLength(0);
    });
  }

  it('login also needs the Turnstile secret and the Resend key', async () => {
    for (const over of [{ TURNSTILE_SECRET_KEY: undefined }, { RESEND_API_KEY: '' }]) {
      const res = await call(env(over), deps, 'login', { body: { email: ADMIN, 'cf-turnstile-response': 'tok' } });
      expect(res.status).toBe(503);
    }
  });

  it('ADMIN_EMAILS is comma-separated and case-insensitive', () => {
    expect([...adminEmails({ ADMIN_EMAILS: ' A@B.test ,c@d.test,,junk' })]).toEqual(['a@b.test', 'c@d.test']);
  });
});

describe('POST /api/manage/login', () => {
  it('answers the same for an allowed and an unknown address; only the allowed one gets a code', async () => {
    const a = await login(ADMIN.toUpperCase());
    const b = await login('stranger@example.test');
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    const [ja, jb] = [await a.json(), await b.json()];
    expect(ja).toEqual(jb);
    expect(ja).toEqual({ ok: true, message: MANAGE_TEXT.codeSent });
    expect(a.headers.get('set-cookie')).toBeNull();
    expect(box.mails.map((m) => m.to[0])).toEqual([ADMIN]);
    const code = codeIn(box.mails[0]);
    expect(code).toMatch(/^\d{6}$/);
    // Only an HMAC of the code is stored.
    const rows = (await h.db.prepare('SELECT * FROM admin_login_codes').all<Record<string, unknown>>()).results;
    expect(rows).toHaveLength(1);
    expect(rows[0].email).toBe(ADMIN);
    expect(rows[0].code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain(code);
    expect(Date.parse(String(rows[0].expires_at)) - Date.parse(String(rows[0].created_at))).toBe(10 * 60 * 1000);
    // Audit: code sent for the allowed address, refused for the other; never the code.
    const audit = await auditRows();
    expect(audit.map((r) => [r.email, r.action])).toEqual([[ADMIN, 'sign-in-code-sent'], ['stranger@example.test', 'sign-in-refused']]);
    expect(JSON.stringify(audit)).not.toContain(code!);
    expect(logs.join('\n')).not.toContain(code!);
  });

  it('with waitUntil, neither the allowed nor the refused branch is awaited before the answer', async () => {
    for (const email of [ADMIN, 'stranger@example.test']) {
      const pending: Promise<unknown>[] = [];
      const res = await call(env(), { ...deps, waitUntil: (p) => pending.push(p) }, 'login', { body: { email, 'cf-turnstile-response': 'tok' }, ip: freshIp() });
      expect(res.status).toBe(200);
      expect(pending).toHaveLength(1);
      await Promise.all(pending);
    }
    expect(box.mails).toHaveLength(1);
    expect((await auditRows()).map((r) => r.action)).toEqual(['sign-in-code-sent', 'sign-in-refused']);
  });

  it('a failed email still gives the neutral answer, and is audited', async () => {
    box.state.resend = 'fail';
    const res = await login(ADMIN);
    expect(res.status).toBe(200);
    expect((await auditRows()).map((r) => r.action)).toEqual(['sign-in-code-failed']);
  });

  it('needs Turnstile and a valid address', async () => {
    box.state.turnstile = 'failed';
    expect((await login(ADMIN)).status).toBe(400);
    box.state.turnstile = 'down';
    expect((await login(ADMIN)).status).toBe(503);
    box.state.turnstile = 'ok';
    const missing = await call(env(), deps, 'login', { body: { email: ADMIN } });
    expect(missing.status).toBe(400); // no token: Turnstile refuses before any lookup
    const bad = await login('not an address');
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBe('invalid_email');
    expect(box.mails).toHaveLength(0);
  });

  it(`rate limits ${LIMITS.loginPerEmailHour} an hour per address, the same for allowed and unknown addresses`, async () => {
    for (const email of [ADMIN, 'stranger@example.test']) {
      for (let i = 0; i < LIMITS.loginPerEmailHour; i++) expect((await login(email)).status).toBe(200);
      const limited = await login(email);
      expect(limited.status).toBe(429);
      expect(await limited.json()).toMatchObject({ ok: false, error: 'rate_limited' });
    }
  });

  it(`rate limits ${LIMITS.loginPerIpHour} an hour per IP`, async () => {
    const ip = freshIp();
    for (let i = 0; i < LIMITS.loginPerIpHour; i++) expect((await login(`person${i}@example.test`, { ip })).status).toBe(200);
    expect((await login('one-more@example.test', { ip })).status).toBe(429);
  });

  it('only POST', async () => {
    const res = await call(env(), deps, 'login', { method: 'GET' });
    expect(res.status).toBe(405);
  });
});

describe('CSRF: state-changing routes need the same origin and a non-form body', () => {
  const posts = ['login', 'verify', 'logout', 'files/upload/start', 'files/upload/complete', 'files/upload/abort', 'files/delete', 'orders/ord_1/resend'];
  it('a foreign or missing Origin, or a cross-site fetch, is 403', async () => {
    const token = await signIn(env(), deps);
    for (const path of posts) {
      expect((await call(env(), deps, path, { body: {}, cookie: token, origin: 'https://evil.example' })).status, path).toBe(403);
      expect((await call(env(), deps, path, { body: {}, cookie: token, origin: null })).status, path).toBe(403);
      expect((await call(env(), deps, path, { body: {}, cookie: token, headers: { 'sec-fetch-site': 'cross-site' } })).status, path).toBe(403);
    }
    expect((await call(env(), deps, 'files/upload/part?uploadId=x&partNumber=1', { raw: new Uint8Array(4), cookie: token, origin: 'https://evil.example' })).status).toBe(403);
  });

  it('a form post (urlencoded, multipart, text/plain) is 415', async () => {
    const token = await signIn(env(), deps);
    for (const ct of ['application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'text/plain']) {
      for (const path of posts) {
        expect((await call(env(), deps, path, { raw: 'email=a', contentType: ct, cookie: token })).status, `${path} ${ct}`).toBe(415);
      }
      expect((await call(env(), deps, 'files/upload/part?uploadId=x&partNumber=1', { raw: 'x', contentType: ct, cookie: token })).status).toBe(415);
    }
    // The part route takes raw bytes only, not JSON.
    expect((await call(env(), deps, 'files/upload/part?uploadId=x&partNumber=1', { body: {}, cookie: token })).status).toBe(415);
  });

  it('SITE_URL origin is accepted as well as the request origin', async () => {
    const e = env({ SITE_URL: 'https://www.epmusic.example' });
    const res = await call(e, deps, 'logout', { body: {}, origin: 'https://www.epmusic.example' });
    expect(res.status).toBe(200);
  });
});

describe('POST /api/manage/verify', () => {
  it('a correct code signs in with a strict cookie; the cookie holds no code and no allowlist', async () => {
    await login(ADMIN);
    const code = lastCode();
    const res = await verify(ADMIN, code.slice(0, 3) + ' ' + code.slice(3));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, email: ADMIN, message: MANAGE_TEXT.signedIn });
    const cookie = res.headers.get('set-cookie')!;
    expect(cookie.startsWith(`${COOKIE_NAME}=v1.`)).toBe(true);
    for (const attr of ['Path=/', 'HttpOnly', 'Secure', 'SameSite=Strict', `Max-Age=${SESSION_TTL_SECONDS}`]) expect(cookie).toContain(attr);
    expect(cookie).not.toMatch(/Domain=/i);
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(cookieFrom(res)!.split('.')[1])!));
    expect(Object.keys(payload).sort()).toEqual(['email', 'exp', 'iat', 'sid']);
    expect(payload.exp - payload.iat).toBe(12 * 3600);
    expect(cookie).not.toContain(code);
    expect(cookie).not.toContain(OWNER);
    // The session works.
    const me = await call(env(), deps, 'session', { cookie: cookieFrom(res) });
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({ ok: true, email: ADMIN });
    expect((await auditRows()).map((r) => r.action)).toEqual(['sign-in-code-sent', 'sign-in']);
  });

  it('a used code cannot be replayed', async () => {
    await login(ADMIN);
    const code = lastCode();
    expect((await verify(ADMIN, code)).status).toBe(200);
    const again = await verify(ADMIN, code);
    expect(again.status).toBe(401);
    expect(await again.json()).toEqual({ ok: false, error: 'invalid_code', message: MANAGE_TEXT.invalidCode });
  });

  it('an expired code is refused', async () => {
    await login(ADMIN);
    const res = await verify(ADMIN, lastCode(), { now: new Date(Date.now() + 10 * 60 * 1000 + 1000) });
    expect(res.status).toBe(401);
  });

  it(`${MAX_CODE_ATTEMPTS} wrong codes kill the code; ${MAX_CODE_ATTEMPTS - 1} wrong then right still works`, async () => {
    await login(ADMIN);
    const code = lastCode();
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < MAX_CODE_ATTEMPTS; i++) expect((await verify(ADMIN, wrong)).status).toBe(401);
    expect((await verify(ADMIN, code)).status).toBe(401);
    const audit = await auditRows();
    expect(audit.filter((r) => r.action === 'sign-in-failed').map((r) => r.detail)).toEqual([
      ...[1, 2, 3, 4].map((n) => `wrong code (attempt ${n} of 5)`), 'wrong code (attempt 5 of 5, the code is now dead)',
      'no live code (expired, used, replaced or too many attempts)',
    ]);

    await login(ADMIN);
    const fresh = lastCode();
    const wrong2 = fresh === '000000' ? '111111' : '000000';
    for (let i = 0; i < MAX_CODE_ATTEMPTS - 1; i++) expect((await verify(ADMIN, wrong2)).status).toBe(401);
    expect((await verify(ADMIN, fresh)).status).toBe(200);
  });

  it('a new code replaces the old one', async () => {
    await login(ADMIN);
    const first = lastCode();
    await login(ADMIN);
    const second = lastCode();
    if (first !== second) expect((await verify(ADMIN, first)).status).toBe(401);
    expect((await verify(ADMIN, second)).status).toBe(200);
  });

  it('an address that is not allowed, a malformed code and a code for another address are the same 401', async () => {
    await login(ADMIN);
    const code = lastCode();
    for (const [email, c] of [['stranger@example.test', code], [ADMIN, '12345'], [ADMIN, 'abcdef'], [OWNER, code]]) {
      const res = await verify(email, c);
      expect(res.status).toBe(401);
      expect((await res.json()).error).toBe('invalid_code');
    }
    expect((await verify(ADMIN, code)).status).toBe(200);
  });

  it('parallel guesses cannot exceed the attempt limit', async () => {
    await login(ADMIN);
    const code = lastCode();
    const guesses = Array.from({ length: 12 }, (_, i) => String((Number(code) + 1 + i) % 1_000_000).padStart(6, '0'));
    await Promise.all(guesses.map((g) => verify(ADMIN, g)));
    const row = await h.db.prepare('SELECT attempts FROM admin_login_codes WHERE email = ?').bind(ADMIN).first<{ attempts: number }>();
    expect(row!.attempts).toBe(MAX_CODE_ATTEMPTS);
    expect((await verify(ADMIN, code)).status).toBe(401);
  });

  it(`rate limits ${LIMITS.verifyPerIpHour} checks an hour per IP`, async () => {
    const ip = freshIp();
    for (let i = 0; i < LIMITS.verifyPerIpHour; i++) await verify('stranger@example.test', '123456', { ip });
    expect((await verify('stranger@example.test', '123456', { ip })).status).toBe(429);
  });

  it(`stops after ${LIMITS.wrongCodesPerEmailDay} wrong codes a day for one address`, async () => {
    for (let round = 0; round < LIMITS.wrongCodesPerEmailDay / MAX_CODE_ATTEMPTS; round++) {
      await h.db.prepare('DELETE FROM rate_limits WHERE scope = ?').bind('manage-login').run();
      await login(ADMIN);
      const code = lastCode();
      const wrong = code === '000000' ? '111111' : '000000';
      for (let i = 0; i < MAX_CODE_ATTEMPTS; i++) await verify(ADMIN, wrong);
    }
    await h.db.prepare('DELETE FROM rate_limits WHERE scope = ?').bind('manage-login').run();
    await login(ADMIN);
    expect((await verify(ADMIN, lastCode())).status).toBe(429);
  });

  it('codes are six digits, uniform enough', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const c = generateCode();
      expect(c).toMatch(/^\d{6}$/);
      seen.add(c);
    }
    expect(seen.size).toBeGreaterThan(1990);
  });
});

describe('the session cookie', () => {
  it('a tampered, foreign-key or expired cookie is 401 and cleared', async () => {
    const token = await signIn(env(), deps);
    const [v, p, s] = token.split('.');
    const flipped = `${v}.${p}.${s.slice(0, -2)}${s.slice(-2) === 'AA' ? 'AB' : 'AA'}`;
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(p)!));
    const otherEmail = `${v}.${Buffer.from(JSON.stringify({ ...payload, email: OWNER })).toString('base64url')}.${s}`;
    const forgedKey = await crypto.subtle.importKey('raw', new TextEncoder().encode('another-secret-0123456789-0123456789-xyz'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const foreign = await signSession(forgedKey, payload);
    for (const bad of [flipped, otherEmail, foreign, 'garbage', `${token}x`]) {
      const res = await call(env(), deps, 'session', { cookie: bad });
      expect(res.status, bad.slice(0, 20)).toBe(401);
      expect(res.headers.get('set-cookie')).toContain('Max-Age=0');
      expect(await res.json()).toEqual({ ok: false, error: 'unauthenticated', message: MANAGE_TEXT.unauthenticated });
    }
    const later = await call(env(), { ...deps, now: () => new Date(Date.now() + (SESSION_TTL_SECONDS + 60) * 1000) }, 'session', { cookie: token });
    expect(later.status).toBe(401);
    expect((await call(env(), deps, 'session', { cookie: token })).status).toBe(200);
  });

  it('a cookie signed under a rotated secret stops working', async () => {
    const token = await signIn(env(), deps);
    expect((await call(env({ ADMIN_SESSION_SECRET: `${SECRET}-rotated` }), deps, 'session', { cookie: token })).status).toBe(401);
  });

  it('two cookies of the same name are refused', async () => {
    const token = await signIn(env(), deps);
    const res = await call(env(), deps, 'session', { headers: { cookie: `${COOKIE_NAME}=${token}; ${COOKIE_NAME}=${token}` } });
    expect(res.status).toBe(401);
  });

  it('an address removed from ADMIN_EMAILS after sign-in is refused at once, and the session ends', async () => {
    const token = await signIn(env(), deps);
    const res = await call(env({ ADMIN_EMAILS: OWNER }), deps, 'files', { cookie: token });
    expect(res.status).toBe(401);
    expect((await auditRows()).at(-1)).toMatchObject({ email: ADMIN, action: 'session-refused' });
    // Putting the address back does not revive that session.
    expect((await call(env(), deps, 'session', { cookie: token })).status).toBe(401);
  });

  it('logout ends the session on the server and clears the cookie', async () => {
    const token = await signIn(env(), deps);
    const out = await call(env(), deps, 'logout', { body: {}, cookie: token });
    expect(out.status).toBe(200);
    expect(out.headers.get('set-cookie')).toContain('Max-Age=0');
    expect((await call(env(), deps, 'session', { cookie: token })).status).toBe(401);
    expect((await auditRows()).at(-1)).toMatchObject({ email: ADMIN, action: 'sign-out' });
    // Logging out without a session is fine.
    expect((await call(env(), deps, 'logout', { body: {} })).status).toBe(200);
  });

  it('a hand-made token for a session that was never created is refused', async () => {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const now = Math.floor(Date.now() / 1000);
    const token = await signSession(key, { sid: 'A'.repeat(22), email: ADMIN, iat: now, exp: now + 60 });
    expect(await verifySessionToken(key, token, now)).not.toBeNull(); // the signature itself is fine
    expect((await call(env(), deps, 'session', { cookie: token })).status).toBe(401); // but no session row
  });
});

describe('every protected route refuses an unauthenticated request', () => {
  it.each(PROTECTED)('%s %s', async (method, path) => {
    const opts = method === 'POST'
      ? (path.startsWith('files/upload/part') ? { raw: new Uint8Array(8) } : { body: {} })
      : {};
    const res = await call(env(), deps, path, { method, ...opts });
    expect(res.status).toBe(401);
    expect(res.headers.get('x-robots-tag')).toBe('noindex');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('a GET on a POST route is 405 and changes nothing', async () => {
    const token = await signIn(env(), deps);
    for (const path of ['files/upload/start', 'files/delete', 'orders/ord_1/resend']) {
      expect((await call(env(), deps, path, { method: 'GET', cookie: token })).status).toBe(405);
    }
    expect((await call(env(), deps, 'files', { method: 'POST', body: {}, cookie: token })).status).toBe(405);
  });
});

describe('GET /api/manage/audit', () => {
  it('lists the latest entries, newest first, without codes or tokens', async () => {
    const token = await signIn(env(), deps);
    const res = await call(env(), deps, 'audit', { cookie: token });
    expect(res.status).toBe(200);
    const { entries } = await res.json() as { entries: { email: string; action: string; at: string }[] };
    expect(entries.map((e) => e.action)).toEqual(['sign-in', 'sign-in-code-sent']);
    expect(JSON.stringify(entries)).not.toContain(token);
    for (let i = 0; i < 120; i++) await h.db.prepare("INSERT INTO admin_audit (at, email, action, detail) VALUES ('2026-01-01T00:00:00.000Z', 'x@y.test', 'download', NULL)").run();
    const many = await (await call(env(), deps, 'audit', { cookie: token })).json() as { entries: unknown[] };
    expect(many.entries).toHaveLength(100);
  });
});

void SITE;
