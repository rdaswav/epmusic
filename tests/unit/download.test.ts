import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import { clearJwksCache } from '../../src/lib/access';
import type { Catalogue, CatalogueProduct } from '../../src/lib/catalogue';
import { createPendingOrder, type D1Database, type OrderRow, type OrderStatus } from '../../src/lib/db';
import { DOWNLOAD_TEXT, handleDownload, parseRange, type DownloadEnv } from '../../src/lib/download-handler';
import { fulfilOrder, type FulfilmentStep } from '../../src/lib/fulfilment';
import { downloadLinksStep } from '../../src/lib/fulfilment-steps';
import { b64urlEncode, licencePdfKey, signToken, verifyToken } from '../../src/lib/links';
import type { R2Bucket } from '../../src/lib/r2';
import { handleResend, type ResendDeps, type ResendEnv, type SendLinksArgs } from '../../src/lib/resend-handler';
import { resetDb } from './helpers/d1';

// The generated catalogue.json only exists after a build; tests inject the catalogue.
vi.mock('../../src/lib/catalogue', () => ({ getCatalogue: () => { throw new Error('use deps.catalogue'); } }));

const base = buildCatalogue(resolve(__dirname, '../..')) as Catalogue;
const all = Object.values(base.products);
const pkgA: CatalogueProduct = { ...all.find((p) => p.kind === 'package')!, files: ['Script.pdf', 'tracks/01 Overture.mp3', 'Missing.mp4'] };
const pkgB: CatalogueProduct = { ...all.filter((p) => p.kind === 'package')[1], files: ['Other Script.pdf'] };
const catalogue: Catalogue = { ...base, products: { ...base.products, [pkgA.sku]: pkgA, [pkgB.sku]: pkgB } };

const SECRET = 'test-signing-key-0123456789abcdef-not-real';
const SITE = 'https://shop.example.test';
const ORDER_A = 'ord_00000000-0000-4000-8000-00000000000a';
const ORDER_B = 'ord_00000000-0000-4000-8000-00000000000b';
const KEY_SCRIPT = `products/${pkgA.sku}/Script.pdf`;
const KEY_TRACK = `products/${pkgA.sku}/tracks/01 Overture.mp3`;
const KEY_MISSING = `products/${pkgA.sku}/Missing.mp4`;
const KEY_B = `products/${pkgB.sku}/Other Script.pdf`;
const SCRIPT = new TextEncoder().encode('%PDF-1.7 fixture script 0123456789');
const TRACK = new Uint8Array(4096).map((_, i) => i % 251);

let db: D1Database;
let r2: R2Bucket & { put(k: string, v: Uint8Array, o?: unknown): Promise<unknown> };
let dispose: () => Promise<void>;
beforeAll(async () => {
  const proxy = await getPlatformProxy<{ DB: any; DELIVERABLES: any }>({ persist: false });
  db = proxy.env.DB;
  r2 = proxy.env.DELIVERABLES;
  dispose = proxy.dispose;
  await r2.put(KEY_SCRIPT, SCRIPT, { httpMetadata: { contentType: 'application/pdf' } });
  await r2.put(KEY_TRACK, TRACK);
  await r2.put(KEY_B, new TextEncoder().encode('order B file'));
  await r2.put(`licences/${ORDER_A}/EP-2026-0001.pdf`, new TextEncoder().encode('%PDF licence'));
}, 60000);
afterAll(async () => { await dispose?.(); });

let logs: Record<string, unknown>[] = [];
beforeEach(async () => {
  await resetDb(db);
  logs = [];
  vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
    try { logs.push(JSON.parse(String(line))); } catch { /* not ours */ }
  });
  clearJwksCache();
  await addOrder(ORDER_A, 'cs_test_a', pkgA, 'fulfilled', 'EP-2026-0001');
  await addOrder(ORDER_B, 'cs_test_b', pkgB, 'paid', 'EP-2026-0002');
});

async function addOrder(id: string, session: string, p: CatalogueProduct, status: OrderStatus, licence: string | null) {
  await createPendingOrder(db, {
    id, stripeSessionId: session, customerEmail: 'buyer@example.com', schoolName: 'Test School', performances: 2,
    items: [{ sku: p.sku, quantity: 1, unitAmount: p.unitAmount }], amountTotal: p.unitAmount,
  });
  await db.prepare('UPDATE orders SET status = ?, licence_number = ? WHERE id = ?').bind(status, licence, id).run();
}
const setStatus = (id: string, s: OrderStatus) => db.prepare('UPDATE orders SET status = ? WHERE id = ?').bind(s, id).run();

const NOW = new Date('2026-11-23T10:00:00Z');
const nowS = Math.floor(NOW.getTime() / 1000);
const dlEnv = (over: Partial<DownloadEnv> = {}): DownloadEnv => ({
  DB: db, DELIVERABLES: r2, DOWNLOAD_SIGNING_KEY: SECRET, SITE_URL: SITE, ...over,
});
const tokenFor = (orderId: string, key: string, exp = nowS + 3600) => signToken({ orderId, key, exp }, SECRET);
const dl = async (token: string, init: RequestInit = {}, env = dlEnv()) =>
  handleDownload(new Request(`${SITE}/dl/${token}`, init), token, env, { catalogue, now: () => NOW });

const expectPrivate = (res: Response) => {
  expect(res.headers.get('cache-control')).toBe('private, no-store');
  expect(res.headers.get('x-robots-tag')).toBe('noindex');
  expect(res.headers.get('referrer-policy')).toBe('no-referrer');
};

describe('GET /dl/<token>', () => {
  it('serves a fixture with the right headers', async () => {
    const res = await dl(await tokenFor(ORDER_A, KEY_SCRIPT));
    expect(res.status).toBe(200);
    expectPrivate(res);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="Script.pdf"');
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect(res.headers.get('content-length')).toBe(String(SCRIPT.length));
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(SCRIPT);
    expect(logs.at(-1)).toMatchObject({ src: 'download', outcome: 'served', orderId: ORDER_A, status: 200 });
  });

  it('derives Content-Type from the extension when R2 has none, and the file name from the key', async () => {
    const res = await dl(await tokenFor(ORDER_A, KEY_TRACK));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('audio/mpeg');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="01 Overture.mp3"');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(TRACK);
  });

  it('serves a paid (not yet fulfilled) order', async () => {
    const res = await dl(await tokenFor(ORDER_B, KEY_B));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('order B file');
  });

  it('serves the order licence PDF stored at licencePdfKey', async () => {
    const key = licencePdfKey({ id: ORDER_A, licence_number: 'EP-2026-0001' })!;
    const res = await dl(await tokenFor(ORDER_A, key));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="EP-2026-0001.pdf"');
  });

  it('Range request gives 206 with the right bytes', async () => {
    const t = await tokenFor(ORDER_A, KEY_TRACK);
    const res = await dl(t, { headers: { range: 'bytes=100-299' } });
    expect(res.status).toBe(206);
    expectPrivate(res);
    expect(res.headers.get('content-range')).toBe(`bytes 100-299/${TRACK.length}`);
    expect(res.headers.get('content-length')).toBe('200');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(TRACK.slice(100, 300));

    const open = await dl(t, { headers: { range: 'bytes=4000-' } });
    expect(open.status).toBe(206);
    expect(open.headers.get('content-range')).toBe(`bytes 4000-4095/${TRACK.length}`);
    expect(new Uint8Array(await open.arrayBuffer())).toEqual(TRACK.slice(4000));

    const suffix = await dl(t, { headers: { range: 'bytes=-10' } });
    expect(suffix.status).toBe(206);
    expect(new Uint8Array(await suffix.arrayBuffer())).toEqual(TRACK.slice(-10));
  });

  it('unsatisfiable range is 416; If-Range with a stale ETag gets the whole file', async () => {
    const t = await tokenFor(ORDER_A, KEY_TRACK);
    const bad = await dl(t, { headers: { range: 'bytes=5000-6000' } });
    expect(bad.status).toBe(416);
    expect(bad.headers.get('content-range')).toBe(`bytes */${TRACK.length}`);
    const stale = await dl(t, { headers: { range: 'bytes=0-9', 'if-range': '"stale"' } });
    expect(stale.status).toBe(200);
    expect((await stale.arrayBuffer()).byteLength).toBe(TRACK.length);
    const etag = (await dl(t, { method: 'HEAD' })).headers.get('etag')!;
    const fresh = await dl(t, { headers: { range: 'bytes=0-9', 'if-range': etag } });
    expect(fresh.status).toBe(206);
  });

  it('parseRange edge cases', () => {
    expect(parseRange(null, 10)).toBeNull();
    expect(parseRange('bytes=0-0', 10)).toEqual({ offset: 0, length: 1 });
    expect(parseRange('bytes=5-100', 10)).toEqual({ offset: 5, length: 5 });
    expect(parseRange('bytes=-20', 10)).toEqual({ offset: 0, length: 10 });
    expect(parseRange('bytes=0-1,4-5', 10)).toBeNull();
    expect(parseRange('items=0-1', 10)).toBeNull();
    expect(parseRange('bytes=5-2', 10)).toBeNull();
    expect(parseRange('bytes=-0', 10)).toBe('unsatisfiable');
    expect(parseRange('bytes=10-', 10)).toBe('unsatisfiable');
  });

  it('HEAD works with no body; POST gets 405', async () => {
    const t = await tokenFor(ORDER_A, KEY_SCRIPT);
    const head = await dl(t, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expectPrivate(head);
    expect(head.headers.get('content-length')).toBe(String(SCRIPT.length));
    expect(head.headers.get('content-disposition')).toBe('attachment; filename="Script.pdf"');
    expect(head.body).toBeNull();
    const ranged = await dl(t, { method: 'HEAD', headers: { range: 'bytes=0-3' } });
    expect(ranged.status).toBe(206);
    const post = await dl(t, { method: 'POST' });
    expect(post.status).toBe(405);
    expect(post.headers.get('allow')).toBe('GET, HEAD');
  });

  it('refunded or failed order gets 410', async () => {
    const t = await tokenFor(ORDER_A, KEY_SCRIPT);
    await setStatus(ORDER_A, 'refunded');
    const res = await dl(t);
    expect(res.status).toBe(410);
    expectPrivate(res);
    expect(await res.text()).toBe(DOWNLOAD_TEXT.gone);
    await setStatus(ORDER_A, 'failed');
    expect((await dl(t)).status).toBe(410);
  });

  it('a key outside the order product files is 403, even signed for another order', async () => {
    // Valid signature for order A, but naming order B's file.
    const cross = await dl(await tokenFor(ORDER_A, KEY_B));
    expect(cross.status).toBe(403);
    expect(await cross.text()).toBe(DOWNLOAD_TEXT.invalid);
    // Order B's own licence PDF key is not order A's.
    const lic = await dl(await tokenFor(ORDER_A, `licences/${ORDER_B}/EP-2026-0002.pdf`));
    expect(lic.status).toBe(403);
    // Arbitrary bucket key.
    expect((await dl(await tokenFor(ORDER_A, 'products/../secret'))).status).toBe(403);
    expect(logs.some((l) => l.outcome === 'key_not_allowed')).toBe(true);
  });

  it('a missing object is 404 and logged', async () => {
    const res = await dl(await tokenFor(ORDER_A, KEY_MISSING));
    expect(res.status).toBe(404);
    expectPrivate(res);
    expect(logs.at(-1)).toMatchObject({ outcome: 'object_missing', orderId: ORDER_A, key: KEY_MISSING });
  });

  it('bad, tampered or expired token is 403 with how to get fresh links, without touching D1', async () => {
    const forbiddenDb = new Proxy({}, { get() { throw new Error('DB must not be accessed'); } }) as D1Database;
    const env = dlEnv({ DB: forbiddenDb });
    const good = await tokenFor(ORDER_A, KEY_SCRIPT);
    const expired = await tokenFor(ORDER_A, KEY_SCRIPT, nowS);
    const [p, s] = good.split('.');
    const flipped = `${p}.${s[0] === 'A' ? 'B' : 'A'}${s.slice(1)}`;
    for (const t of ['', 'nonsense', expired, flipped, `${b64urlEncode(new Uint8Array([1, 2, 3]))}.${s}`]) {
      const res = await dl(t, {}, env);
      expect(res.status, t).toBe(403);
      expectPrivate(res);
      expect(await res.text()).toBe(DOWNLOAD_TEXT.invalid);
    }
    expect(DOWNLOAD_TEXT.invalid).toMatch(/reply to your order email/);
  });

  it('never reveals whether an order exists: unknown and pending orders look like a bad token', async () => {
    const unknown = await dl(await tokenFor('ord_does_not_exist', KEY_SCRIPT));
    await setStatus(ORDER_B, 'pending');
    const pending = await dl(await tokenFor(ORDER_B, KEY_B));
    const bad = await dl('x.y');
    for (const r of [unknown, pending, bad]) expect(r.status).toBe(403);
    const bodies = await Promise.all([unknown.text(), pending.text(), bad.text()]);
    expect(new Set(bodies).size).toBe(1);
  });

  it('missing or short signing key is 500 without touching D1', async () => {
    const forbiddenDb = new Proxy({}, { get() { throw new Error('DB must not be accessed'); } }) as D1Database;
    const t = await tokenFor(ORDER_A, KEY_SCRIPT);
    expect((await dl(t, {}, dlEnv({ DB: forbiddenDb, DOWNLOAD_SIGNING_KEY: undefined }))).status).toBe(500);
    expect((await dl(t, {}, dlEnv({ DB: forbiddenDb, DOWNLOAD_SIGNING_KEY: 'too-short' }))).status).toBe(500);
  });
});

describe('download-links step inside fulfilOrder (D1 + R2)', () => {
  it('a paid package gets working links in job.outputs, after the licence is issued', async () => {
    const ORDER_C = 'ord_00000000-0000-4000-8000-00000000000c';
    await addOrder(ORDER_C, 'cs_test_c', pkgA, 'pending', null);
    const order = (await db.prepare('SELECT * FROM orders WHERE id = ?').bind(ORDER_C).first<OrderRow>())!;
    let outputs: Record<string, unknown> = {};
    const capture: FulfilmentStep = { name: 'capture', run: async (j) => { outputs = j.outputs; } };
    const r = await fulfilOrder(order, {
      db, catalogue, steps: [downloadLinksStep, capture], env: dlEnv(),
      event: { id: 'evt_c', type: 'checkout.session.completed' }, now: () => NOW,
    });
    expect(r.outcome).toBe('fulfilled');
    const links = outputs.downloadLinks as { label: string; url: string }[];
    expect(links.map((l) => l.label)).toEqual(['Script.pdf', '01 Overture.mp3', 'Missing.mp4']);
    expect(outputs.downloadLinksExpireAt).toBe(new Date((nowS + 30 * 86400) * 1000).toISOString());
    const res = await dl(links[0].url.split('/dl/')[1]);
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(SCRIPT);
    // The step is repeatable, so nothing is recorded for it.
    const rows = await db.prepare('SELECT step FROM fulfilment_steps WHERE order_id = ?').bind(ORDER_C).all();
    expect(rows.results.map((x: any) => x.step)).toEqual(['capture']);
  });
});

// ------------------------------------------------------------ admin resend

const TEAM = 'epmusic-test.cloudflareaccess.com';
const AUD = 'a'.repeat(64);
const CERTS = `https://${TEAM}/cdn-cgi/access/certs`;
const alg = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
let good: CryptoKeyPair;
let rogue: CryptoKeyPair;
let jwks: unknown;
beforeAll(async () => {
  good = await crypto.subtle.generateKey(alg, true, ['sign', 'verify']) as CryptoKeyPair;
  rogue = await crypto.subtle.generateKey(alg, true, ['sign', 'verify']) as CryptoKeyPair;
  const pub = await crypto.subtle.exportKey('jwk', good.publicKey);
  jwks = { keys: [{ kty: 'RSA', n: pub.n, e: pub.e, kid: 'k1', alg: 'RS256', use: 'sig' }] };
});

let jwksCalls: string[] = [];
const jwksFetch = (async (url: unknown) => {
  jwksCalls.push(String(url));
  return String(url) === CERTS
    ? new Response(JSON.stringify(jwks), { headers: { 'content-type': 'application/json' } })
    : new Response('not found', { status: 404 });
}) as unknown as typeof fetch;
beforeEach(() => { jwksCalls = []; });

const enc = new TextEncoder();
const b64json = (o: unknown) => b64urlEncode(enc.encode(JSON.stringify(o)));
async function jwt(claims: Record<string, unknown> = {}, opts: { key?: CryptoKey; header?: Record<string, unknown> } = {}) {
  const h = b64json({ alg: 'RS256', kid: 'k1', typ: 'JWT', ...opts.header });
  const p = b64json({
    aud: [AUD], email: 'owner@example.com', iss: `https://${TEAM}`, sub: 'user-1', type: 'app',
    iat: nowS - 10, nbf: nowS - 10, exp: nowS + 3600, ...claims,
  });
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', opts.key ?? good.privateKey, enc.encode(`${h}.${p}`));
  return `${h}.${p}.${b64urlEncode(new Uint8Array(sig))}`;
}

const rsEnv = (over: Partial<ResendEnv> = {}): ResendEnv => ({
  DB: db, DELIVERABLES: r2, DOWNLOAD_SIGNING_KEY: SECRET, SITE_URL: SITE,
  ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, ...over,
});
function resendReq(body: unknown, token?: string | null, headers: Record<string, string> = {}) {
  const h: Record<string, string> = { 'content-type': 'application/json', ...headers };
  if (token) h['cf-access-jwt-assertion'] = token;
  return new Request(`${SITE}/api/admin/resend`, { method: 'POST', headers: h, body: JSON.stringify(body) });
}
const resend = (req: Request, env = rsEnv(), deps: ResendDeps = {}) =>
  handleResend(req, env, { catalogue, fetch: jwksFetch, now: () => NOW, ...deps });

describe('POST /api/admin/resend', () => {
  it('accepts a valid Access JWT signed by the JWKS key and returns fresh links', async () => {
    const res = await resend(resendReq({ orderId: ORDER_A }, await jwt()));
    expect(res.status).toBe(200);
    const body = await res.json() as { orderId: string; links: { label: string; url: string }[]; sent: boolean; expiresAt: string };
    expect(body.orderId).toBe(ORDER_A);
    expect(body.sent).toBe(false);
    expect(body.links.map((l) => l.label)).toEqual(['Script.pdf', '01 Overture.mp3', 'Missing.mp4', 'EP-2026-0001.pdf']);
    expect(body.expiresAt).toBe(new Date((nowS + 30 * 86400) * 1000).toISOString());
    // The links work on /dl/.
    const t = body.links[0].url.split('/dl/')[1];
    expect((await verifyToken(t, SECRET, nowS)).ok).toBe(true);
    expect((await dl(t)).status).toBe(200);
    expect(jwksCalls).toEqual([CERTS]);
    const line = logs.find((l) => l.src === 'admin-resend' && l.outcome === 'links_issued');
    expect(line).toMatchObject({ requestedBy: 'owner@example.com', orderId: ORDER_A });
    expect(JSON.stringify(logs)).not.toContain('buyer@example.com');
  });

  it('finds the order by Stripe session id and calls sendLinks with newEmail', async () => {
    const sent: SendLinksArgs[] = [];
    const res = await resend(resendReq({ sessionId: 'cs_test_b', newEmail: 'new@example.com' }, await jwt()),
      rsEnv(), { sendLinks: async (a) => { sent.push(a); } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ orderId: ORDER_B, sent: true, to: 'new@example.com' });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'new@example.com', requestedBy: 'owner@example.com' });
    expect(sent[0].order.id).toBe(ORDER_B);
    expect(sent[0].links.map((l) => l.label)).toEqual(['Other Script.pdf']);
    expect(logs.find((l) => l.outcome === 'resent')).toMatchObject({ orderId: ORDER_B, emailChanged: true });
  });

  it('defaults to the order email; a failed send returns 502 with the links', async () => {
    const res = await resend(resendReq({ orderId: ORDER_A }, await jwt()), rsEnv(),
      { sendLinks: async () => { throw new Error('mail down'); } });
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ sent: false, to: 'buyer@example.com' });
  });

  it('rejects a missing JWT with 401', async () => {
    const res = await resend(resendReq({ orderId: ORDER_A }, null));
    expect(res.status).toBe(401);
    expect(jwksCalls).toEqual([]);
  });

  it('rejects a wrong aud, an expired token and a bad signature with 403', async () => {
    const cases = [
      await jwt({ aud: ['b'.repeat(64)] }),
      await jwt({ aud: 'b'.repeat(64) }),
      await jwt({ exp: nowS - 1 }),
      await jwt({ exp: nowS }),
      await jwt({}, { key: rogue.privateKey }),
    ];
    // Valid signature, payload swapped afterwards.
    const [h, , s] = (await jwt()).split('.');
    cases.push(`${h}.${b64json({ aud: [AUD], email: 'attacker@example.com', iss: `https://${TEAM}`, exp: nowS + 3600 })}.${s}`);
    for (const t of cases) {
      const res = await resend(resendReq({ orderId: ORDER_A }, t));
      expect(res.status).toBe(403);
    }
    expect(logs.filter((l) => l.outcome === 'forbidden').map((l) => l.reason)).toEqual([
      'JWT aud mismatch', 'JWT aud mismatch', 'JWT expired', 'JWT expired',
      'JWT signature invalid', 'JWT signature invalid',
    ]);
  });

  it('rejects a wrong iss, a future nbf, other algorithms, an unknown kid and junk', async () => {
    const unsigned = `${b64json({ alg: 'none', kid: 'k1' })}.${b64json({ aud: [AUD], iss: `https://${TEAM}`, exp: nowS + 60 })}.`;
    const hmacKey = await crypto.subtle.importKey('raw', enc.encode('k'.repeat(32)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const hh = b64json({ alg: 'HS256', kid: 'k1' });
    const hp = b64json({ aud: [AUD], email: 'x@example.com', iss: `https://${TEAM}`, exp: nowS + 60 });
    const hs = b64urlEncode(new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, enc.encode(`${hh}.${hp}`))));
    for (const t of [
      await jwt({ iss: 'https://evil.cloudflareaccess.com' }),
      await jwt({ nbf: nowS + 3600 }),
      await jwt({ exp: undefined }),
      await jwt({}, { header: { kid: 'unknown' } }),
      await jwt({}, { header: { alg: 'RS512' } }),
      unsigned, `${hh}.${hp}.${hs}`, 'a.b.c', 'not-a-jwt',
    ]) {
      expect((await resend(resendReq({ orderId: ORDER_A }, t))).status, t.slice(0, 30)).toBe(403);
    }
  });

  it('missing Access config is refused (403) without fetching the JWKS', async () => {
    const t = await jwt();
    for (const over of [
      { ACCESS_TEAM_DOMAIN: undefined }, { ACCESS_AUD: undefined }, { ACCESS_AUD: '' },
      { ACCESS_TEAM_DOMAIN: 'evil.example.com' }, { ACCESS_TEAM_DOMAIN: `${TEAM}/../x` },
    ]) {
      expect((await resend(resendReq({ orderId: ORDER_A }, t), rsEnv(over))).status).toBe(403);
    }
    expect(jwksCalls).toEqual([]);
    expect(logs.filter((l) => l.outcome === 'config_error')).toHaveLength(5);
  });

  it('caches the JWKS per isolate', async () => {
    await resend(resendReq({ orderId: ORDER_A }, await jwt()));
    await resend(resendReq({ orderId: ORDER_B }, await jwt()));
    expect(jwksCalls).toEqual([CERTS]);
  });

  it('refuses cross-site requests and non-JSON bodies (CSRF)', async () => {
    const t = await jwt();
    expect((await resend(resendReq({ orderId: ORDER_A }, t, { origin: 'https://evil.example' }))).status).toBe(403);
    expect((await resend(resendReq({ orderId: ORDER_A }, t, { 'sec-fetch-site': 'cross-site' }))).status).toBe(403);
    expect((await resend(resendReq({ orderId: ORDER_A }, t, { origin: SITE }))).status).toBe(200);
    const form = new Request(`${SITE}/api/admin/resend`, {
      method: 'POST', headers: { 'cf-access-jwt-assertion': t }, body: new URLSearchParams({ orderId: ORDER_A }),
    });
    expect((await resend(form)).status).toBe(415);
  });

  it('validates input, unknown orders and unpaid orders', async () => {
    const t = await jwt();
    for (const b of [{}, { orderId: ORDER_A, sessionId: 'cs_test_a' }, { orderId: 5 }, { orderId: '../x' },
      { orderId: ORDER_A, newEmail: 'not an email' }]) {
      expect((await resend(resendReq(b, t))).status, JSON.stringify(b)).toBe(400);
    }
    expect((await resend(resendReq({ orderId: 'ord_nope' }, t))).status).toBe(404);
    await setStatus(ORDER_A, 'refunded');
    const refunded = await resend(resendReq({ orderId: ORDER_A }, t));
    expect(refunded.status).toBe(409);
    expect(await refunded.json()).toMatchObject({ status: 'refunded' });
  });

  it('GET gets 405; an injected test verifier is the only bypass', async () => {
    const get = await resend(new Request(`${SITE}/api/admin/resend`));
    expect(get.status).toBe(405);
    const res = await resend(resendReq({ orderId: ORDER_A }, null), rsEnv({ ACCESS_AUD: undefined }), {
      verifyAccess: async () => ({ subject: 'tester@example.com', email: 'tester@example.com', claims: {} }),
    });
    expect(res.status).toBe(200);
  });
});
