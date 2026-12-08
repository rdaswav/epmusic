// Passkey sign-in for /api/manage/*: adding a passkey, signing in with it, the 30-day sessions, and every way it must refuse.
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import { COOKIE_NAME, MANAGE_TEXT, SESSION_TTL_SECONDS, TRUSTED_SESSION_TTL_SECONDS } from '../../src/lib/admin-auth';
import { cleanName, deviceName, MAX_PASSKEYS_PER_ADDRESS, PASSKEY_LIMITS } from '../../src/lib/admin-passkeys';
import type { Catalogue } from '../../src/lib/catalogue';
import type { ManageDeps } from '../../src/lib/manage-handler';
import { resetDb } from './helpers/d1';
import { ADMIN, baseEnv, call, codeIn, cookieFrom, freshIp, mailbox, OWNER, signIn, SITE, startHarness, type Harness } from './helpers/manage';
import { createPasskey, type VirtualPasskey } from './helpers/passkey';

vi.mock('../../src/lib/catalogue', () => ({ getCatalogue: () => { throw new Error('use deps.catalogue'); } }));
const catalogue = buildCatalogue(resolve(__dirname, '../..')) as Catalogue;

const RP_ID = new URL(SITE).hostname;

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
const auditRows = async () => (await h.db.prepare('SELECT email, action, detail FROM admin_audit ORDER BY id').all<{ email: string; action: string; detail: string | null }>()).results;
const at = (ms: number) => ({ ...deps, now: () => new Date(Date.now() + ms) });

/** Signs in with the emailed code, then adds a passkey. Returns the code-session token and the virtual authenticator. */
async function addPasskey(email = ADMIN, over: { userVerified?: boolean; origin?: string; rpID?: string; token?: string } = {}) {
  const token = over.token ?? await signIn(env(), deps, email);
  const opts = await call(env(), deps, 'passkey/register/options', { cookie: token, body: {} });
  expect(opts.status).toBe(200);
  const { options } = (await opts.json()) as { options: { challenge: string } };
  const { registration, passkey } = await createPasskey({ challenge: options.challenge, origin: over.origin ?? SITE, rpID: over.rpID ?? RP_ID, userVerified: over.userVerified });
  const res = await call(env(), deps, 'passkey/register/verify', { cookie: token, body: { response: registration } });
  return { token, passkey, res, options };
}

async function loginChallenge(ip = freshIp()): Promise<string> {
  const res = await call(env(), deps, 'passkey/login/options', { body: {}, ip });
  expect(res.status).toBe(200);
  return ((await res.json()) as { options: { challenge: string } }).options.challenge;
}
const loginWith = async (passkey: VirtualPasskey, o: { counter?: number; origin?: string; rpID?: string; userVerified?: boolean; challenge?: string; ip?: string; now?: number } = {}) => {
  const challenge = o.challenge ?? await loginChallenge(o.ip);
  const response = await passkey.assert({ challenge, origin: o.origin ?? SITE, rpID: o.rpID ?? RP_ID, counter: o.counter, userVerified: o.userVerified });
  return call(env(), o.now ? at(o.now) : deps, 'passkey/login/verify', { body: { response }, ip: o.ip ?? freshIp() });
};
const expectRefused = async (res: Response) => {
  expect(res.status).toBe(401);
  expect(await res.json()).toEqual({ ok: false, error: 'passkey_failed', message: MANAGE_TEXT.passkeyFailed });
  expect(res.headers.get('set-cookie')).toBeNull();
};

describe('adding a passkey', () => {
  it('needs a signed-in session on both routes', async () => {
    for (const path of ['passkey/register/options', 'passkey/register/verify', 'passkeys/remove']) {
      const res = await call(env(), deps, path, { body: {} });
      expect(res.status, path).toBe(401);
    }
    expect((await call(env(), deps, 'passkeys')).status).toBe(401);
  });

  it('stores the passkey for the signed-in address, lists it and audits it (no key material in the answer or the audit)', async () => {
    const { token, res, passkey } = await addPasskey();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { message: string; passkey: { id: string; name: string } };
    expect(body.message).toBe(MANAGE_TEXT.passkeyAdded);
    expect(body.passkey.id).toBe(passkey.credentialId);
    const list = (await (await call(env(), deps, 'passkeys', { cookie: token })).json()) as { passkeys: { id: string; name: string; createdAt: string; lastUsedAt: string | null }[] };
    expect(list.passkeys).toHaveLength(1);
    expect(list.passkeys[0]).toMatchObject({ id: passkey.credentialId, lastUsedAt: null });
    const row = await h.db.prepare('SELECT email, rp_id, public_key FROM admin_passkeys').first<{ email: string; rp_id: string; public_key: string }>();
    expect(row).toMatchObject({ email: ADMIN, rp_id: RP_ID });
    expect(row!.public_key.length).toBeGreaterThan(40);
    const audit = (await auditRows()).find((r) => r.action === 'passkey-added')!;
    expect(audit.email).toBe(ADMIN);
    expect(JSON.stringify(audit)).not.toContain(row!.public_key);
    expect(logs.join('\n')).not.toContain(row!.public_key);
  });

  it('asks for a fingerprint, face or PIN, and for a passkey the browser can keep (user verification and discoverable key required)', async () => {
    const token = await signIn(env(), deps);
    const { options } = (await (await call(env(), deps, 'passkey/register/options', { cookie: token, body: {} })).json()) as { options: any };
    expect(options.authenticatorSelection).toMatchObject({ userVerification: 'required', residentKey: 'required' });
    expect(options.rp).toMatchObject({ id: RP_ID, name: 'EPmusic' });
    expect(options.user.name).toBe(ADMIN);
    expect(options.attestation).toBe('none');
  });

  it('refuses a registration where the person did not verify themselves on the device', async () => {
    const { res } = await addPasskey(ADMIN, { userVerified: false });
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe('passkey_failed');
    expect((await h.db.prepare('SELECT COUNT(*) AS n FROM admin_passkeys').first<{ n: number }>())!.n).toBe(0);
  });

  it('refuses a registration made for another site name or origin', async () => {
    expect((await addPasskey(ADMIN, { rpID: 'evil.example.test' })).res.status).toBe(400);
    expect((await addPasskey(ADMIN, { origin: 'https://evil.example.test' })).res.status).toBe(400);
    expect((await h.db.prepare('SELECT COUNT(*) AS n FROM admin_passkeys').first<{ n: number }>())!.n).toBe(0);
  });

  it('a registration challenge works once, only for the address that asked, and expires after 5 minutes', async () => {
    const token = await signIn(env(), deps);
    const { options } = (await (await call(env(), deps, 'passkey/register/options', { cookie: token, body: {} })).json()) as { options: { challenge: string } };
    const { registration } = await createPasskey({ challenge: options.challenge, origin: SITE, rpID: RP_ID });
    // Another signed-in address cannot use Elisa's challenge.
    const other = await signIn(env(), deps, OWNER);
    expect((await call(env(), deps, 'passkey/register/verify', { cookie: other, body: { response: registration } })).status).toBe(400);
    // Her own use works once ...
    expect((await call(env(), deps, 'passkey/register/verify', { cookie: token, body: { response: registration } })).status).toBe(200);
    // ... and a replay does not.
    expect((await call(env(), deps, 'passkey/register/verify', { cookie: token, body: { response: registration } })).status).toBe(400);

    const again = (await (await call(env(), deps, 'passkey/register/options', { cookie: token, body: {} })).json()) as { options: { challenge: string } };
    const late = await createPasskey({ challenge: again.options.challenge, origin: SITE, rpID: RP_ID });
    expect((await call(env(), at(6 * 60 * 1000), 'passkey/register/verify', { cookie: token, body: { response: late.registration } })).status).toBe(400);
  });

  it('a sign-in challenge cannot be used to register, and a registration challenge cannot be used to sign in', async () => {
    const token = await signIn(env(), deps);
    const loginC = await loginChallenge();
    const a = await createPasskey({ challenge: loginC, origin: SITE, rpID: RP_ID });
    expect((await call(env(), deps, 'passkey/register/verify', { cookie: token, body: { response: a.registration } })).status).toBe(400);

    const { options } = (await (await call(env(), deps, 'passkey/register/options', { cookie: token, body: {} })).json()) as { options: { challenge: string } };
    const b = await createPasskey({ challenge: options.challenge, origin: SITE, rpID: RP_ID });
    await expectRefused(await loginWith(b.passkey, { challenge: options.challenge }));
  });

  it(`stops at ${MAX_PASSKEYS_PER_ADDRESS} passkeys per address`, async () => {
    const token = await signIn(env(), deps);
    for (let i = 0; i < MAX_PASSKEYS_PER_ADDRESS; i++) expect((await addPasskey(ADMIN, { token })).res.status).toBe(200);
    const res = await call(env(), deps, 'passkey/register/options', { cookie: token, body: {} });
    expect(res.status).toBe(409);
    expect((await res.json() as { error: string }).error).toBe('passkey_limit');
  });

  it('names the device from the browser, or from what she typed, never with markup', async () => {
    expect(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe('iPhone');
    expect(deviceName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe('Mac');
    expect(deviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('Windows computer');
    expect(deviceName(null)).toBe('This device');
    expect(cleanName('  Elisa <b>laptop</b>\n ', 'x')).not.toMatch(/[<>\n]/);
    expect(cleanName('', 'Mac')).toBe('Mac');
    expect(cleanName('a'.repeat(200), 'Mac')).toHaveLength(60);
  });
});

describe('signing in with a passkey', () => {
  it('needs no address and no emailed code: it gives the usual cookie, for 30 days, and the session works', async () => {
    const { passkey } = await addPasskey();
    const mailsBefore = box.mails.length;
    const res = await loginWith(passkey);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; email: string; expiresAt: string };
    expect(body).toMatchObject({ ok: true, email: ADMIN });
    expect(Date.parse(body.expiresAt) - Date.now()).toBeGreaterThan((TRUSTED_SESSION_TTL_SECONDS - 60) * 1000);
    const cookie = res.headers.get('set-cookie')!;
    for (const attr of [`${COOKIE_NAME}=v1.`, 'Path=/', 'HttpOnly', 'Secure', 'SameSite=Strict', `Max-Age=${TRUSTED_SESSION_TTL_SECONDS}`]) expect(cookie).toContain(attr);
    expect(box.mails.length).toBe(mailsBefore); // no email involved
    const session = await call(env(), deps, 'session', { cookie: cookieFrom(res)! });
    expect(session.status).toBe(200);
    expect((await session.json() as { email: string }).email).toBe(ADMIN);
    const row = await h.db.prepare('SELECT last_used_at FROM admin_passkeys').first<{ last_used_at: string | null }>();
    expect(row!.last_used_at).not.toBeNull();
    const audit = (await auditRows()).filter((r) => r.action === 'sign-in');
    expect(audit.at(-1)!.detail).toContain('passkey');
  });

  it('the session lasts 30 days, then ends', async () => {
    const { passkey } = await addPasskey();
    const token = cookieFrom(await loginWith(passkey))!;
    expect((await call(env(), at(29 * 24 * 3600 * 1000), 'session', { cookie: token })).status).toBe(200);
    expect((await call(env(), at(31 * 24 * 3600 * 1000), 'session', { cookie: token })).status).toBe(401);
  });

  it('the sign-in challenge works once (a captured response cannot be replayed) and expires after 5 minutes', async () => {
    const { passkey } = await addPasskey();
    const challenge = await loginChallenge();
    const response = await passkey.assert({ challenge, origin: SITE, rpID: RP_ID });
    expect((await call(env(), deps, 'passkey/login/verify', { body: { response }, ip: freshIp() })).status).toBe(200);
    await expectRefused(await call(env(), deps, 'passkey/login/verify', { body: { response }, ip: freshIp() }));

    const stale = await loginChallenge();
    const late = await passkey.assert({ challenge: stale, origin: SITE, rpID: RP_ID });
    await expectRefused(await call(env(), at(6 * 60 * 1000), 'passkey/login/verify', { body: { response: late }, ip: freshIp() }));
  });

  it('a made-up challenge, an unknown passkey, and an answer without the fingerprint are all the same refusal', async () => {
    const { passkey } = await addPasskey();
    await expectRefused(await loginWith(passkey, { challenge: 'bWFkZS11cC1jaGFsbGVuZ2U' }));
    const stranger = await createPasskey({ challenge: 'x', origin: SITE, rpID: RP_ID });
    await expectRefused(await loginWith(stranger.passkey));
    await expectRefused(await loginWith(passkey, { userVerified: false }));
  });

  it('refuses a response signed for another origin or site name, or of the wrong type', async () => {
    const { passkey } = await addPasskey();
    await expectRefused(await loginWith(passkey, { origin: 'https://evil.example.test' }));
    await expectRefused(await loginWith(passkey, { rpID: 'evil.example.test' }));
    const c = await loginChallenge();
    const wrongType = await passkey.assert({ challenge: c, origin: SITE, rpID: RP_ID, type: 'webauthn.create' });
    await expectRefused(await call(env(), deps, 'passkey/login/verify', { body: { response: wrongType }, ip: freshIp() }));
  });

  it('a counter that goes backwards is refused (a cloned authenticator), forwards is fine', async () => {
    const { passkey } = await addPasskey();
    expect((await loginWith(passkey, { counter: 5 })).status).toBe(200);
    await expectRefused(await loginWith(passkey, { counter: 3 }));
    await expectRefused(await loginWith(passkey, { counter: 5 }));
    expect((await loginWith(passkey, { counter: 6 })).status).toBe(200);
    expect((await h.db.prepare('SELECT counter FROM admin_passkeys').first<{ counter: number }>())!.counter).toBe(6);
  });

  it('synced passkeys that always report 0 keep working', async () => {
    const { passkey } = await addPasskey();
    expect((await loginWith(passkey, { counter: 0 })).status).toBe(200);
    expect((await loginWith(passkey, { counter: 0 })).status).toBe(200);
  });

  it('a passkey made on another site name does not work here', async () => {
    const { passkey } = await addPasskey();
    await h.db.prepare('UPDATE admin_passkeys SET rp_id = ?').bind('other.example.test').run();
    await expectRefused(await loginWith(passkey));
    expect((await auditRows()).some((r) => r.action === 'passkey-sign-in-failed' && /site name/.test(r.detail ?? ''))).toBe(true);
  });

  it('an address taken out of ADMIN_EMAILS is refused at once, and audited', async () => {
    const { passkey } = await addPasskey();
    const challenge = await loginChallenge();
    const response = await passkey.assert({ challenge, origin: SITE, rpID: RP_ID });
    const res = await call(env({ ADMIN_EMAILS: OWNER }), deps, 'passkey/login/verify', { body: { response }, ip: freshIp() });
    await expectRefused(res);
    const failed = (await auditRows()).find((r) => r.action === 'passkey-sign-in-failed')!;
    expect(failed).toMatchObject({ email: ADMIN, detail: 'address no longer in ADMIN_EMAILS' });
  });

  it('each address signs in as itself', async () => {
    const elisa = (await addPasskey(ADMIN)).passkey;
    const owner = (await addPasskey(OWNER)).passkey;
    expect((await (await loginWith(owner)).json() as { email: string }).email).toBe(OWNER);
    expect((await (await loginWith(elisa)).json() as { email: string }).email).toBe(ADMIN);
  });

  it(`rate limits the options (${PASSKEY_LIMITS.optionsPerIpHour} an hour) and the checks (${PASSKEY_LIMITS.verifyPerIpHour} an hour) per connection`, async () => {
    const ip = '10.77.0.1';
    for (let i = 0; i < PASSKEY_LIMITS.optionsPerIpHour; i++) expect((await call(env(), deps, 'passkey/login/options', { body: {}, ip })).status).toBe(200);
    const res = await call(env(), deps, 'passkey/login/options', { body: {}, ip });
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('3600');

    const ip2 = '10.77.0.2';
    for (let i = 0; i < PASSKEY_LIMITS.verifyPerIpHour; i++) await call(env(), deps, 'passkey/login/verify', { body: { response: {} }, ip: ip2 });
    expect((await call(env(), deps, 'passkey/login/verify', { body: { response: {} }, ip: ip2 })).status).toBe(429);
  });

  it('is a same-origin, JSON-only POST like every other write', async () => {
    for (const path of ['passkey/login/options', 'passkey/login/verify']) {
      expect((await call(env(), deps, path, { body: {}, origin: 'https://evil.example.test' })).status, path).toBe(403);
      expect((await call(env(), deps, path, { body: {}, origin: null })).status, path).toBe(403);
      expect((await call(env(), deps, path, { raw: 'a=b', contentType: 'application/x-www-form-urlencoded' })).status, path).toBe(415);
      expect((await call(env(), deps, path, { method: 'GET' })).status, path).toBe(405);
    }
  });

  it('malformed bodies are refused, not crashes', async () => {
    for (const response of [undefined, null, 'x', 5, [], {}, { id: 5 }, { id: 'a', response: {} }, { id: 'a', response: { clientDataJSON: '!!!' } }]) {
      await expectRefused(await call(env(), deps, 'passkey/login/verify', { body: { response }, ip: freshIp() }));
    }
    expect((await call(env(), deps, 'passkey/login/verify', { raw: '{nope', contentType: 'application/json', ip: freshIp() })).status).toBe(400);
  });

  it('answers 503 when the admin area is not configured', async () => {
    for (const path of ['passkey/login/options', 'passkey/login/verify']) {
      expect((await call(env({ ADMIN_SESSION_SECRET: undefined }), deps, path, { body: {} })).status, path).toBe(503);
    }
  });
});

describe('removing a passkey', () => {
  it('stops it working at once and audits it; other passkeys keep working', async () => {
    const a = await addPasskey();
    const b = await addPasskey();
    const res = await call(env(), deps, 'passkeys/remove', { cookie: a.token, body: { id: a.passkey.credentialId } });
    expect(res.status).toBe(200);
    expect((await res.json() as { message: string }).message).toBe(MANAGE_TEXT.passkeyRemoved);
    await expectRefused(await loginWith(a.passkey));
    expect((await loginWith(b.passkey)).status).toBe(200);
    const list = (await (await call(env(), deps, 'passkeys', { cookie: a.token })).json()) as { passkeys: { id: string }[] };
    expect(list.passkeys.map((p) => p.id)).toEqual([b.passkey.credentialId]);
    expect((await auditRows()).some((r) => r.action === 'passkey-removed' && r.email === ADMIN)).toBe(true);
  });

  it('cannot remove, or even see, another address\'s passkey', async () => {
    const elisa = await addPasskey(ADMIN);
    const ownerToken = await signIn(env(), deps, OWNER);
    expect((await call(env(), deps, 'passkeys/remove', { cookie: ownerToken, body: { id: elisa.passkey.credentialId } })).status).toBe(404);
    const list = (await (await call(env(), deps, 'passkeys', { cookie: ownerToken })).json()) as { passkeys: unknown[] };
    expect(list.passkeys).toEqual([]);
    expect((await loginWith(elisa.passkey)).status).toBe(200);
  });

  it('an unknown or malformed id is a 404', async () => {
    const token = await signIn(env(), deps);
    for (const id of [undefined, '', 5, 'nope', 'x'.repeat(2000)]) {
      expect((await call(env(), deps, 'passkeys/remove', { cookie: token, body: { id } })).status).toBe(404);
    }
  });
});

describe('keeping this device signed in after an emailed code', () => {
  const codeSignIn = async (trust?: boolean) => {
    const ip = freshIp();
    await call(env(), deps, 'login', { body: { email: ADMIN, 'cf-turnstile-response': 'tok' }, ip });
    const code = codeIn([...box.mails].reverse().find((m) => m.to[0] === ADMIN)!)!;
    return call(env(), deps, 'verify', { body: { email: ADMIN, code, ...(trust === undefined ? {} : { trust }) }, ip });
  };

  it('by default the session is 12 hours', async () => {
    const res = await codeSignIn();
    expect(res.headers.get('set-cookie')).toContain(`Max-Age=${SESSION_TTL_SECONDS}`);
    expect((await call(env(), at((SESSION_TTL_SECONDS + 60) * 1000), 'session', { cookie: cookieFrom(res)! })).status).toBe(401);
  });

  it('with trust: true it is 30 days, and it is audited', async () => {
    const res = await codeSignIn(true);
    expect(res.headers.get('set-cookie')).toContain(`Max-Age=${TRUSTED_SESSION_TTL_SECONDS}`);
    expect((await call(env(), at(20 * 24 * 3600 * 1000), 'session', { cookie: cookieFrom(res)! })).status).toBe(200);
    expect((await call(env(), at(31 * 24 * 3600 * 1000), 'session', { cookie: cookieFrom(res)! })).status).toBe(401);
    expect((await auditRows()).find((r) => r.action === 'sign-in')!.detail).toMatch(/trusted/);
  });

  it('only a real true counts', async () => {
    for (const trust of ['true', 1, 'yes']) {
      const res = await codeSignIn(trust as unknown as boolean);
      expect(res.headers.get('set-cookie')).toContain(`Max-Age=${SESSION_TTL_SECONDS}`);
    }
  });

  it('a trusted session still ends at logout, and when the address is removed from ADMIN_EMAILS', async () => {
    const res = await codeSignIn(true);
    const token = cookieFrom(res)!;
    expect((await call(env({ ADMIN_EMAILS: OWNER }), deps, 'session', { cookie: token })).status).toBe(401);
    const res2 = await codeSignIn(true);
    const token2 = cookieFrom(res2)!;
    await call(env(), deps, 'logout', { cookie: token2, body: {} });
    expect((await call(env(), deps, 'session', { cookie: token2 })).status).toBe(401);
  });
});
