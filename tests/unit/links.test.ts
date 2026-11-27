import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import type { Catalogue, CatalogueProduct } from '../../src/lib/catalogue';
import type { OrderRow } from '../../src/lib/db';
import type { FulfilmentContext, FulfilmentJob } from '../../src/lib/fulfilment';
import { downloadLinksStep, fulfilmentSteps } from '../../src/lib/fulfilment-steps';
import {
  b64urlDecode, b64urlEncode, DEFAULT_LINK_DAYS, licencePdfKey, LinkConfigError, linkLifetimeDays,
  isReportClaim, normaliseFileKey, orderObjectKeys, REPORT_LINK_DAYS, reportKey, signReportLink, productObjectKeys, signDownloadLinks, signToken, siteOrigin, verifyToken,
  type LinkEnv,
} from '../../src/lib/links';
import type { R2Bucket } from '../../src/lib/r2';

// The generated catalogue.json only exists after a build; tests use buildCatalogue.
vi.mock('../../src/lib/catalogue', () => ({ getCatalogue: () => { throw new Error('use deps.catalogue'); } }));

const base = buildCatalogue(resolve(__dirname, '../..')) as Catalogue;
const SECRET = 'test-signing-key-0123456789abcdef-not-real';
const NOW = 1_800_000_000;
const ORDER_ID = 'ord_00000000-0000-4000-8000-000000000001';
const KEY = 'products/some-sku/Script.pdf';

const enc = new TextEncoder();

/** Builds a v1-format payload by hand (documents the format) with any version byte. */
function rawPayload(version: number, exp: number, orderId: string, key: string): Uint8Array {
  const id = enc.encode(orderId);
  const k = enc.encode(key);
  const b = new Uint8Array(1 + 4 + 1 + id.length + 2 + k.length);
  const dv = new DataView(b.buffer);
  dv.setUint8(0, version);
  dv.setUint32(1, exp);
  dv.setUint8(5, id.length);
  b.set(id, 6);
  dv.setUint16(6 + id.length, k.length);
  b.set(k, 8 + id.length);
  return b;
}
async function hmac(secret: string, msg: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64urlEncode(new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(msg))));
}
/** A correctly signed token for an arbitrary payload. */
async function forge(payload: Uint8Array, secret = SECRET): Promise<string> {
  const p = b64urlEncode(payload);
  return `${p}.${await hmac(secret, `epmusic-dl.${p}`)}`;
}

describe('link tokens', () => {
  it('sign then verify returns the claims', async () => {
    const t = await signToken({ orderId: ORDER_ID, key: KEY, exp: NOW + 60 }, SECRET);
    expect(t).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
    expect(await verifyToken(t, SECRET, NOW)).toEqual({
      ok: true, claims: { version: 1, orderId: ORDER_ID, key: KEY, exp: NOW + 60 },
    });
  });

  it('payload is exactly the documented v1 layout', async () => {
    const t = await signToken({ orderId: ORDER_ID, key: KEY, exp: NOW + 60 }, SECRET);
    expect(t).toBe(await forge(rawPayload(1, NOW + 60, ORDER_ID, KEY)));
  });

  it('handles non-ASCII keys', async () => {
    const key = 'products/x/Überture – Act 1.mp3';
    const t = await signToken({ orderId: ORDER_ID, key, exp: NOW + 60 }, SECRET);
    const r = await verifyToken(t, SECRET, NOW);
    expect(r.ok && r.claims.key).toBe(key);
  });

  it('a tampered payload fails', async () => {
    const t = await signToken({ orderId: ORDER_ID, key: KEY, exp: NOW + 60 }, SECRET);
    const sig = t.split('.')[1];
    // Another order id, the original signature.
    const other = b64urlEncode(rawPayload(1, NOW + 60, ORDER_ID.replace(/1$/, '2'), KEY));
    expect(await verifyToken(`${other}.${sig}`, SECRET, NOW)).toEqual({ ok: false, reason: 'bad_signature' });
    // Longer expiry, the original signature.
    const later = b64urlEncode(rawPayload(1, NOW + 99999, ORDER_ID, KEY));
    expect(await verifyToken(`${later}.${sig}`, SECRET, NOW)).toEqual({ ok: false, reason: 'bad_signature' });
  });

  it('a tampered signature fails', async () => {
    const t = await signToken({ orderId: ORDER_ID, key: KEY, exp: NOW + 60 }, SECRET);
    const [p, s] = t.split('.');
    const bytes = b64urlDecode(s)!;
    bytes[0] ^= 1;
    expect(await verifyToken(`${p}.${b64urlEncode(bytes)}`, SECRET, NOW)).toEqual({ ok: false, reason: 'bad_signature' });
    expect(await verifyToken(`${p}.${s.slice(0, -2)}`, SECRET, NOW)).toEqual({ ok: false, reason: 'malformed' });
  });

  it('a different signing key fails', async () => {
    const t = await signToken({ orderId: ORDER_ID, key: KEY, exp: NOW + 60 }, SECRET);
    expect(await verifyToken(t, `${SECRET}-other`, NOW)).toEqual({ ok: false, reason: 'bad_signature' });
  });

  it('a tampered version fails, and a correctly signed unknown version is refused', async () => {
    const t = await signToken({ orderId: ORDER_ID, key: KEY, exp: NOW + 60 }, SECRET);
    const sig = t.split('.')[1];
    const v2 = rawPayload(2, NOW + 60, ORDER_ID, KEY);
    expect(await verifyToken(`${b64urlEncode(v2)}.${sig}`, SECRET, NOW)).toEqual({ ok: false, reason: 'bad_signature' });
    expect(await verifyToken(await forge(v2), SECRET, NOW)).toEqual({ ok: false, reason: 'unsupported_version' });
    expect(await verifyToken(await forge(rawPayload(0, NOW + 60, ORDER_ID, KEY)), SECRET, NOW))
      .toEqual({ ok: false, reason: 'unsupported_version' });
  });

  it('expired fails (at and after exp)', async () => {
    const t = await signToken({ orderId: ORDER_ID, key: KEY, exp: NOW + 60 }, SECRET);
    expect((await verifyToken(t, SECRET, NOW + 59)).ok).toBe(true);
    expect(await verifyToken(t, SECRET, NOW + 60)).toEqual({ ok: false, reason: 'expired' });
    expect(await verifyToken(t, SECRET, NOW + 86400)).toEqual({ ok: false, reason: 'expired' });
  });

  it('malformed tokens fail without throwing', async () => {
    const good = await signToken({ orderId: ORDER_ID, key: KEY, exp: NOW + 60 }, SECRET);
    const [p, s] = good.split('.');
    // Payload with trailing junk, signed correctly: length check refuses it.
    const junk = new Uint8Array([...rawPayload(1, NOW + 60, ORDER_ID, KEY), 0]);
    // Invalid UTF-8 in the key, signed correctly.
    const badUtf8 = rawPayload(1, NOW + 60, ORDER_ID, 'products/x/ab');
    badUtf8[badUtf8.length - 1] = 0xff;
    for (const t of [
      '', '.', 'abc', `${p}.${s}.x`, `${p}`, `.${s}`, `${p}.${s}=`, `${p}+.${s}`, `${p}.${s}`.padEnd(3000, 'A'),
      await forge(junk), await forge(badUtf8), await forge(new Uint8Array([1, 0, 0])),
    ]) {
      const r = await verifyToken(t, SECRET, NOW);
      expect(r.ok, t.slice(0, 40)).toBe(false);
    }
  });

  it('refuses to sign or verify with an unset or short key', async () => {
    const c = { orderId: ORDER_ID, key: KEY, exp: NOW + 60 };
    const short = 'x'.repeat(31);
    await expect(signToken(c, undefined)).rejects.toBeInstanceOf(LinkConfigError);
    await expect(signToken(c, '')).rejects.toBeInstanceOf(LinkConfigError);
    await expect(signToken(c, short)).rejects.toBeInstanceOf(LinkConfigError);
    await expect(verifyToken('a.b', short, NOW)).rejects.toBeInstanceOf(LinkConfigError);
    await expect(verifyToken('a.b', undefined, NOW)).rejects.toBeInstanceOf(LinkConfigError);
    // 32 bytes is enough (counted as UTF-8 bytes).
    expect(await signToken(c, 'x'.repeat(32))).toBeTruthy();
    expect(await signToken(c, 'é'.repeat(16))).toBeTruthy();
  });
});

describe('R2 keys', () => {
  it('normalises catalogue file entries into products/<sku>/...', () => {
    expect(normaliseFileKey('abc', 'Script.pdf')).toBe('products/abc/Script.pdf');
    expect(normaliseFileKey('abc', '/Script.pdf')).toBe('products/abc/Script.pdf');
    expect(normaliseFileKey('abc', ' tracks/01 Overture.mp3 ')).toBe('products/abc/tracks/01 Overture.mp3');
    expect(normaliseFileKey('abc', 'products/abc/Script.pdf')).toBe('products/abc/Script.pdf');
  });

  it('refuses entries that leave the sku folder', () => {
    for (const bad of [
      'products/other/Script.pdf', '../other/x.pdf', 'a/../../x', './x', 'a//b', 'a\\b', 'x\u0000y', '',
      '   ', 'products/abc/', 'x/', 42, null, 'x'.repeat(1100),
    ]) {
      expect(normaliseFileKey('abc', bad), String(bad)).toBeNull();
    }
    expect(normaliseFileKey('a/b', 'x.pdf')).toBeNull();
  });

  it('productObjectKeys drops invalid entries and duplicates', () => {
    const p = { ...Object.values(base.products)[0], sku: 'abc', files: ['a.pdf', 'products/abc/a.pdf', '../x', 'b.mp3'] };
    expect(productObjectKeys(p)).toEqual(['products/abc/a.pdf', 'products/abc/b.mp3']);
  });

  it('licence PDF key is per order and licence number', () => {
    expect(licencePdfKey({ id: ORDER_ID, licence_number: 'EP-2026-0001' }))
      .toBe(`licences/${ORDER_ID}/EP-2026-0001.pdf`);
    expect(licencePdfKey({ id: ORDER_ID, licence_number: null })).toBeNull();
    expect(licencePdfKey({ id: '../x', licence_number: 'EP-2026-0001' })).toBeNull();
  });
});

describe('link configuration', () => {
  it('lifetime defaults to 30 days and validates the env value', () => {
    expect(DEFAULT_LINK_DAYS).toBe(30);
    expect(linkLifetimeDays({})).toBe(30);
    expect(linkLifetimeDays({ DOWNLOAD_LINK_DAYS: '' })).toBe(30);
    expect(linkLifetimeDays({ DOWNLOAD_LINK_DAYS: '7' })).toBe(7);
    for (const v of ['0', '-1', '1.5', 'abc', '367', '1e3']) {
      expect(() => linkLifetimeDays({ DOWNLOAD_LINK_DAYS: v }), v).toThrow(LinkConfigError);
    }
  });

  it('SITE_URL must be https (http only for localhost)', () => {
    expect(siteOrigin({ SITE_URL: 'https://www.example.test/' })).toBe('https://www.example.test');
    expect(siteOrigin({ SITE_URL: 'http://localhost:4321' })).toBe('http://localhost:4321');
    expect(() => siteOrigin({})).toThrow(LinkConfigError);
    expect(() => siteOrigin({ SITE_URL: 'http://www.example.test' })).toThrow(LinkConfigError);
  });
});

// ------------------------------------------------------------ signDownloadLinks

const pkgBase = Object.values(base.products).find((p) => p.kind === 'package')!;
const pkg: CatalogueProduct = { ...pkgBase, files: ['Script.pdf', 'tracks/01 Overture.mp3', '../escape.pdf'] };
const catalogue: Catalogue = { ...base, products: { ...base.products, [pkg.sku]: pkg } };

function order(over: Partial<OrderRow> = {}): OrderRow {
  return {
    id: ORDER_ID, stripe_session_id: 'cs_test_1', stripe_payment_intent_id: 'pi_1', stripe_invoice_id: null,
    status: 'paid', customer_email: 'buyer@example.com', school_name: 'Test School', performances: 2,
    performance_details: null, items_json: JSON.stringify([{ sku: pkg.sku, quantity: 1, unitAmount: pkg.unitAmount }]),
    amount_total: pkg.unitAmount, currency: 'aud', licence_number: 'EP-2026-0001',
    created_at: '2026-11-23T00:00:00.000Z', updated_at: '2026-11-23T00:00:00.000Z', ...over,
  };
}

/** In-memory head() for the licence PDF lookup. */
const bucketWith = (keys: string[]): R2Bucket => ({
  head: async (k) => (keys.includes(k)
    ? { key: k, size: 1, etag: 'e', httpEtag: '"e"', uploaded: new Date() } : null),
  get: async () => null,
});

const env = (over: Partial<LinkEnv> = {}): LinkEnv => ({
  DOWNLOAD_SIGNING_KEY: SECRET, SITE_URL: 'https://shop.example.test', DELIVERABLES: bucketWith([]), ...over,
});
const at = new Date(NOW * 1000);

describe('signDownloadLinks', () => {
  it('one link per valid catalogue file, labelled with the file name, expiring after 30 days', async () => {
    const log = vi.fn();
    const links = await signDownloadLinks(order(), pkg, env(), at, { log });
    expect(links.map((l) => l.label)).toEqual(['Script.pdf', '01 Overture.mp3']);
    expect(log).toHaveBeenCalledWith({ outcome: 'invalid_file_entries', sku: pkg.sku, count: 1 });
    const keys = [];
    for (const l of links) {
      expect(l.url.startsWith('https://shop.example.test/dl/')).toBe(true);
      const r = await verifyToken(l.url.split('/dl/')[1], SECRET, NOW);
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(r.claims.orderId).toBe(ORDER_ID);
        expect(r.claims.exp).toBe(NOW + 30 * 86400);
        keys.push(r.claims.key);
      }
    }
    expect(keys).toEqual([`products/${pkg.sku}/Script.pdf`, `products/${pkg.sku}/tracks/01 Overture.mp3`]);
  });

  it('honours DOWNLOAD_LINK_DAYS', async () => {
    const [l] = await signDownloadLinks(order(), pkg, env({ DOWNLOAD_LINK_DAYS: '3' }), at);
    const r = await verifyToken(l.url.split('/dl/')[1], SECRET, NOW);
    expect(r.ok && r.claims.exp).toBe(NOW + 3 * 86400);
  });

  it('includes the licence PDF once C-05 has stored it', async () => {
    const lic = `licences/${ORDER_ID}/EP-2026-0001.pdf`;
    expect((await signDownloadLinks(order(), pkg, env(), at)).map((l) => l.label)).not.toContain('EP-2026-0001.pdf');
    const stored = await signDownloadLinks(order(), pkg, env({ DELIVERABLES: bucketWith([lic]) }), at);
    expect(stored.map((l) => l.label)).toEqual(['Script.pdf', '01 Overture.mp3', 'EP-2026-0001.pdf']);
    const forced = await signDownloadLinks(order(), pkg, env(), at, { licencePdf: true });
    expect(forced).toHaveLength(3);
    const off = await signDownloadLinks(order(), pkg, env({ DELIVERABLES: bucketWith([lic]) }), at, { licencePdf: false });
    expect(off).toHaveLength(2);
  });

  it('refuses to sign without a usable key or SITE_URL', async () => {
    await expect(signDownloadLinks(order(), pkg, env({ DOWNLOAD_SIGNING_KEY: 'short' }), at)).rejects.toBeInstanceOf(LinkConfigError);
    await expect(signDownloadLinks(order(), pkg, env({ SITE_URL: undefined }), at)).rejects.toBeInstanceOf(LinkConfigError);
  });

  it('orderObjectKeys covers every item product plus the licence', async () => {
    const keys = await orderObjectKeys(order(), catalogue);
    expect([...keys].sort()).toEqual([
      `licences/${ORDER_ID}/EP-2026-0001.pdf`, `products/${pkg.sku}/Script.pdf`,
      `products/${pkg.sku}/tracks/01 Overture.mp3`,
    ].sort());
    expect((await orderObjectKeys(order({ items_json: 'not json', licence_number: null }), catalogue)).size).toBe(0);
  });
});

describe('download-links fulfilment step', () => {
  function job(over: Partial<FulfilmentJob> = {}, ctxEnv: LinkEnv = env()): FulfilmentJob {
    const ctx = {
      env: ctxEnv, catalogue, steps: [], db: {} as never, event: { id: 'evt_1', type: 'checkout.session.completed' },
      now: () => at, log: vi.fn(),
    } as unknown as FulfilmentContext;
    const o = order();
    return {
      order: o, product: pkg, items: JSON.parse(o.items_json), licence: null, amendedLicence: null,
      existingLicenceNumber: null, outputs: {}, ctx, ...over,
    };
  }

  it('is registered, repeatable and named download-links', () => {
    expect(fulfilmentSteps.map((s) => s.name)).toContain('download-links');
    expect(downloadLinksStep.repeatable).toBe(true);
  });

  it('puts signed links and their expiry in job.outputs', async () => {
    const j = job();
    await downloadLinksStep.run(j);
    const links = j.outputs.downloadLinks as { label: string; url: string }[];
    expect(links.map((l) => l.label)).toEqual(['Script.pdf', '01 Overture.mp3']);
    expect(j.outputs.downloadLinksExpireAt).toBe(new Date((NOW + 30 * 86400) * 1000).toISOString());
    expect((await verifyToken(links[0].url.split('/dl/')[1], SECRET, NOW)).ok).toBe(true);
  });

  it('includes the licence PDF when C-05 reports it stored', async () => {
    const j = job({ outputs: { licencePdfKey: `licences/${ORDER_ID}/EP-2026-0001.pdf` } });
    await downloadLinksStep.run(j);
    expect((j.outputs.downloadLinks as unknown[]).length).toBe(3);
  });

  it('throws on missing config so the webhook retries', async () => {
    await expect(downloadLinksStep.run(job({}, env({ DOWNLOAD_SIGNING_KEY: undefined }))))
      .rejects.toBeInstanceOf(LinkConfigError);
  });
});

describe('report screenshot links (C-13)', () => {
  const env = { DOWNLOAD_SIGNING_KEY: SECRET, SITE_URL: 'https://shop.example.test/' };
  it('signs a 90-day link, independent of DOWNLOAD_LINK_DAYS, for a reports/ key', async () => {
    const key = reportKey('rpt_1', 'a.png');
    expect(key).toBe('reports/rpt_1/a.png');
    const { url, exp } = await signReportLink('rpt_1', key, { ...env, DOWNLOAD_LINK_DAYS: '3' } as never, new Date(NOW * 1000));
    expect(REPORT_LINK_DAYS).toBe(90);
    expect(exp).toBe(NOW + 90 * 86400);
    expect(url.startsWith('https://shop.example.test/dl/')).toBe(true);
    const v = await verifyToken(url.slice(url.lastIndexOf('/dl/') + 4), SECRET, NOW);
    expect(v).toMatchObject({ ok: true, claims: { orderId: 'rpt_1', key, exp } });
    expect(isReportClaim('rpt_1', key)).toBe(true);
  });
  it('throws LinkConfigError for a missing key or SITE_URL', async () => {
    await expect(signReportLink('rpt_1', 'reports/rpt_1/a.png', { ...env, DOWNLOAD_SIGNING_KEY: '' })).rejects.toBeInstanceOf(LinkConfigError);
    await expect(signReportLink('rpt_1', 'reports/rpt_1/a.png', { ...env, SITE_URL: '' })).rejects.toBeInstanceOf(LinkConfigError);
  });
});
