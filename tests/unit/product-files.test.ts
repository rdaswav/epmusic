// C-16: product files delivered from the bucket listing (fulfilment links, the /dl/ allowlist, resend).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import type { Catalogue, CatalogueProduct } from '../../src/lib/catalogue';
import { createPendingOrder, type D1Database, type OrderRow, type OrderStatus } from '../../src/lib/db';
import { handleDownload, type DownloadEnv } from '../../src/lib/download-handler';
import { renderOwnerEmail } from '../../src/lib/email';
import { deliverableKeys, LinkConfigError, orderObjectKeys, signDownloadLinks, signToken } from '../../src/lib/links';
import {
  clearListingCache, compareFileNames, isHiddenName, listedProductKeys, listingCacheSeconds, listProductFiles, usesListing,
} from '../../src/lib/product-files';
import type { R2AdminBucket } from '../../src/lib/r2';
import { handleResend, type SendLinksArgs } from '../../src/lib/resend-handler';
import { resetDb } from './helpers/d1';

vi.mock('../../src/lib/catalogue', () => ({ getCatalogue: () => { throw new Error('use deps.catalogue'); } }));

const ROOT = resolve(__dirname, '../..');
const catalogue = buildCatalogue(ROOT) as Catalogue;
const all = Object.values(catalogue.products);
const pkg = all.find((p) => p.kind === 'package')!;
const choreo = all.find((p) => p.kind === 'choreography')!;
const licence = all.find((p) => p.kind === 'licence')!;
const perusal = all.find((p) => p.kind === 'perusal')!;
const SECRET = 'listing-test-signing-key-0123456789-abcdef';
const SITE = 'https://shop.example.test';

let db: D1Database;
let r2: R2AdminBucket;
let dispose: () => Promise<void>;
beforeAll(async () => {
  const proxy = await getPlatformProxy<{ DB: D1Database; DELIVERABLES: R2AdminBucket }>({ persist: false });
  db = proxy.env.DB;
  r2 = proxy.env.DELIVERABLES;
  dispose = proxy.dispose;
}, 60000);
afterAll(async () => { await dispose?.(); });

const put = (key: string, body = `bytes of ${key}`) => r2.put(key, new TextEncoder().encode(body));
beforeEach(async () => {
  await resetDb(db);
  for (;;) {
    const page = await r2.list({ limit: 1000 });
    if (!page.objects.length) break;
    await r2.delete(page.objects.map((o) => o.key));
  }
  clearListingCache(r2);
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

const source = (cacheSeconds = 0) => ({ bucket: r2, cacheSeconds });
const order = (sku: string, over: Partial<OrderRow> = {}): OrderRow => ({
  id: 'ord_listing_1', stripe_session_id: 'cs_test_l1', stripe_payment_intent_id: 'pi_1', stripe_invoice_id: null, status: 'paid',
  customer_email: 'buyer@example.com', school_name: 'Test School', performances: 2, performance_details: null,
  items_json: JSON.stringify([{ sku, quantity: 1, unitAmount: 100 }]), amount_total: 100, currency: 'aud', licence_number: null,
  created_at: '2026-11-23T00:00:00.000Z', updated_at: '2026-11-23T00:00:00.000Z', perusal_musical: null, ...over,
});

describe('listing rules', () => {
  it('the nine package and choreography products now deliver from the bucket (files: [] in content)', () => {
    const listing = all.filter((p) => p.kind === 'package' || p.kind === 'choreography');
    expect(listing).toHaveLength(9);
    for (const p of listing) {
      expect(p.files, p.sku).toEqual([]);
      expect(usesListing(p)).toBe(true);
    }
    expect(usesListing(licence)).toBe(false);
    expect(usesListing(perusal)).toBe(false);
    expect(usesListing({ ...pkg, files: ['Script.pdf'] })).toBe(false);
    // The content files say so too.
    for (const f of ['the-prize-complete-musical-package', 'the-prize-choreography-video']) {
      expect(readFileSync(resolve(ROOT, `content/products/${f}.md`), 'utf8')).toMatch(/^files: \[\]$/m);
    }
  });

  it('hides dot files, underscore files, junk and editor backups', () => {
    for (const n of ['.DS_Store', '.hidden.pdf', '_draft.pdf', 'Thumbs.db', 'THUMBS.DB', 'desktop.ini', 'Script.pdf~', '']) expect(isHiddenName(n), n).toBe(true);
    for (const n of ['Script.pdf', 'a_b.pdf', 'The Prize - Backdrops.zip']) expect(isHiddenName(n), n).toBe(false);
  });

  it('orders script, sheet music, rehearsal, performance, backdrop, artwork, then the rest, naturally', () => {
    const names = [
      'The Prize - Cover Artwork.zip', 'Notes 10.pdf', 'The Prize - Performance Tracks.zip', 'Notes 2.pdf',
      'The Prize - Backdrops.zip', 'The Prize - Rehearsal Tracks.zip', 'The Christmas Story - Sheet Music.pdf',
      'The Prize - Script and Sheet Music.pdf', 'Choreography Video Link.pdf',
    ];
    expect([...names].sort(compareFileNames)).toEqual([
      'The Prize - Script and Sheet Music.pdf', 'The Christmas Story - Sheet Music.pdf', 'The Prize - Rehearsal Tracks.zip',
      'The Prize - Performance Tracks.zip', 'The Prize - Backdrops.zip', 'The Prize - Cover Artwork.zip',
      'Choreography Video Link.pdf', 'Notes 2.pdf', 'Notes 10.pdf',
    ]);
    expect(['Track 10.mp3', 'track 9.mp3', 'Track 1.mp3'].sort(compareFileNames)).toEqual(['Track 1.mp3', 'track 9.mp3', 'Track 10.mp3']);
  });

  it('lists one level of products/<sku>/ only: no sub-folders, no trash, no hidden files, no other sku', async () => {
    const p = `products/${pkg.sku}/`;
    await Promise.all([
      put(`${p}The Prize - Backdrops.zip`), put(`${p}The Prize - Script (Word).docx`), put(`${p}.DS_Store`), put(`${p}_old.pdf`),
      put(`${p}trash/2026-01-01T00:00:00.000Z/x.pdf`), put(`${p}Tracks/01.mp3`), put(`${p}`), put(`products/${pkg.sku}-extra/Other.pdf`),
      put(`trash/2026-01-01T00:00:00.000Z/${p}Gone.pdf`), put(`products/${choreo.sku}/Video.pdf`),
    ]);
    const files = await listProductFiles(r2, pkg.sku);
    expect(files.map((f) => f.name)).toEqual(['The Prize - Script (Word).docx', 'The Prize - Backdrops.zip']);
    expect(files[0]).toMatchObject({ key: `${p}The Prize - Script (Word).docx`, size: expect.any(Number), uploaded: expect.stringMatching(/Z$/) });
  });

  it('PRODUCT_LISTING_CACHE_SECONDS: 0 to 30, default 30', () => {
    expect(listingCacheSeconds({})).toBe(30);
    expect(listingCacheSeconds({ PRODUCT_LISTING_CACHE_SECONDS: '0' })).toBe(0);
    expect(listingCacheSeconds({ PRODUCT_LISTING_CACHE_SECONDS: '12' })).toBe(12);
    expect(listingCacheSeconds({ PRODUCT_LISTING_CACHE_SECONDS: '99' })).toBe(30);
    expect(listingCacheSeconds({ PRODUCT_LISTING_CACHE_SECONDS: 'x' })).toBe(30);
  });

  it('caches per sku for at most the configured seconds, and an admin write clears it', async () => {
    let t = 1_000_000;
    const s = { bucket: r2, cacheSeconds: 30, now: () => t };
    await put(`products/${pkg.sku}/A.pdf`);
    expect(await listedProductKeys(pkg.sku, s)).toEqual([`products/${pkg.sku}/A.pdf`]);
    await put(`products/${pkg.sku}/B.pdf`);
    expect(await listedProductKeys(pkg.sku, s)).toHaveLength(1); // cached
    t += 30_000;
    expect(await listedProductKeys(pkg.sku, s)).toHaveLength(2); // expired after 30 s
    await put(`products/${pkg.sku}/C.pdf`);
    clearListingCache(r2, pkg.sku);
    expect(await listedProductKeys(pkg.sku, s)).toHaveLength(3);
    await put(`products/${pkg.sku}/D.pdf`);
    expect(await listedProductKeys(pkg.sku, source(0))).toHaveLength(4); // 0: never cached
  });
});

describe('deliverableKeys', () => {
  it('listing product: what is in the bucket now', async () => {
    expect(await deliverableKeys(order(pkg.sku), pkg, source())).toEqual([]);
    await put(`products/${pkg.sku}/New Script.pdf`);
    expect(await deliverableKeys(order(pkg.sku), pkg, source())).toEqual([`products/${pkg.sku}/New Script.pdf`]);
  });

  it('a non-empty files list stays an explicit override (old behaviour)', async () => {
    await put(`products/${pkg.sku}/New Script.pdf`);
    const explicit: CatalogueProduct = { ...pkg, files: ['Listed.pdf'] };
    expect(await deliverableKeys(order(pkg.sku), explicit, source())).toEqual([`products/${pkg.sku}/Listed.pdf`]);
  });

  it('licence: nothing; perusal: the C-14 mapping, never the listing', async () => {
    await put(`products/${licence.sku}/Stray.pdf`);
    await put(`products/${perusal.sku}/Stray.pdf`);
    const mapped = perusal.perusalScripts![0];
    expect(await deliverableKeys(order(licence.sku), licence, source())).toEqual([]);
    expect(await deliverableKeys(order(perusal.sku, { perusal_musical: mapped.musical }), perusal, source())).toEqual([`products/${perusal.sku}/${mapped.file}`]);
    expect(await deliverableKeys(order(perusal.sku), perusal, source())).toEqual([]);
  });

  it('a listing product without a bucket is a configuration error, not an empty delivery', async () => {
    await expect(deliverableKeys(order(pkg.sku), pkg, {})).rejects.toBeInstanceOf(LinkConfigError);
    await expect(signDownloadLinks(order(pkg.sku), pkg, { DOWNLOAD_SIGNING_KEY: SECRET, SITE_URL: SITE })).rejects.toBeInstanceOf(LinkConfigError);
  });

  it('signDownloadLinks signs the files in the bucket at that moment, in delivery order', async () => {
    const p = `products/${pkg.sku}/`;
    await put(`${p}The Prize - Cover Artwork.zip`);
    await put(`${p}The Prize - Script and Sheet Music.pdf`);
    const env = { DOWNLOAD_SIGNING_KEY: SECRET, SITE_URL: SITE, DELIVERABLES: r2, PRODUCT_LISTING_CACHE_SECONDS: '0' };
    const log = vi.fn();
    expect((await signDownloadLinks(order(pkg.sku), pkg, env, new Date(), { licencePdf: false, log })).map((l) => l.label))
      .toEqual(['The Prize - Script and Sheet Music.pdf', 'The Prize - Cover Artwork.zip']);
    await put(`${p}The Prize - Rehearsal Tracks.zip`);
    expect((await signDownloadLinks(order(pkg.sku), pkg, env, new Date(), { licencePdf: false })).map((l) => l.label))
      .toEqual(['The Prize - Script and Sheet Music.pdf', 'The Prize - Rehearsal Tracks.zip', 'The Prize - Cover Artwork.zip']);
    // An empty folder is logged (the owner email says "none").
    await signDownloadLinks(order(choreo.sku), choreo, env, new Date(), { licencePdf: false, log });
    expect(log).toHaveBeenCalledWith({ outcome: 'no_product_files', sku: choreo.sku });
  });
});

describe('/dl/ and resend with a listing product', () => {
  const ORDER = 'ord_00000000-0000-4000-8000-0000000000c1';
  const NOW = new Date('2026-11-23T10:00:00Z');
  const dlEnv = (): DownloadEnv => ({ DB: db, DELIVERABLES: r2, DOWNLOAD_SIGNING_KEY: SECRET, SITE_URL: SITE, PRODUCT_LISTING_CACHE_SECONDS: '0' });
  const tokenFor = (key: string) => signToken({ orderId: ORDER, key, exp: Math.floor(NOW.getTime() / 1000) + 3600 }, SECRET);
  const dl = async (key: string) => { const t = await tokenFor(key); return handleDownload(new Request(`${SITE}/dl/${t}`), t, dlEnv(), { catalogue, now: () => NOW }); };
  async function addOrder(status: OrderStatus) {
    await createPendingOrder(db, {
      id: ORDER, stripeSessionId: 'cs_test_c1', customerEmail: 'buyer@example.com', schoolName: 'S', performances: 2,
      items: [{ sku: pkg.sku, quantity: 1, unitAmount: pkg.unitAmount }], amountTotal: pkg.unitAmount,
    });
    await db.prepare('UPDATE orders SET status = ? WHERE id = ?').bind(status, ORDER).run();
  }

  it('a file uploaded after the sale is served; a deleted one stops; refund and tamper behave as before', async () => {
    await addOrder('fulfilled');
    const key = `products/${pkg.sku}/Late Addition.pdf`;
    expect((await dl(key)).status).toBe(403); // not there: not part of the order
    await put(key, '%PDF late');
    const ok = await dl(key);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe('%PDF late');
    // Another product's folder, a hidden file and a nested path are never allowed.
    await put(`products/${choreo.sku}/Other.pdf`);
    await put(`products/${pkg.sku}/.secret.pdf`);
    await put(`products/${pkg.sku}/trash/x.pdf`);
    for (const k of [`products/${choreo.sku}/Other.pdf`, `products/${pkg.sku}/.secret.pdf`, `products/${pkg.sku}/trash/x.pdf`]) expect((await dl(k)).status, k).toBe(403);
    // Deleted (moved away): the key is no longer in the listing.
    await r2.delete(key);
    expect((await dl(key)).status).toBe(403);
    // A tampered token is still 403 and a refund still 410.
    await put(key, '%PDF late');
    const t = await tokenFor(key);
    const tampered = `${t.slice(0, -1)}${t.endsWith('A') ? 'B' : 'A'}`;
    expect((await handleDownload(new Request(`${SITE}/dl/${tampered}`), tampered, dlEnv(), { catalogue, now: () => NOW })).status).toBe(403);
    await db.prepare("UPDATE orders SET status = 'refunded' WHERE id = ?").bind(ORDER).run();
    expect((await dl(key)).status).toBe(410);
  });

  it('a missing bucket is a 500, not a silent 403', async () => {
    await addOrder('paid');
    const t = await tokenFor(`products/${pkg.sku}/A.pdf`);
    const res = await handleDownload(new Request(`${SITE}/dl/${t}`), t, { ...dlEnv(), DELIVERABLES: undefined }, { catalogue, now: () => NOW });
    expect(res.status).toBe(500);
  });

  it('orderObjectKeys follows the listing', async () => {
    await addOrder('paid');
    await put(`products/${pkg.sku}/One.pdf`);
    const row = (await db.prepare('SELECT * FROM orders WHERE id = ?').bind(ORDER).first<OrderRow>())!;
    expect([...(await orderObjectKeys(row, catalogue, source()))]).toEqual([`products/${pkg.sku}/One.pdf`]);
  });

  it('the admin resend links the files in the bucket now', async () => {
    await addOrder('fulfilled');
    await put(`products/${pkg.sku}/Now.pdf`);
    const sent: SendLinksArgs[] = [];
    const res = await handleResend(
      new Request(`${SITE}/api/admin/resend`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ orderId: ORDER }) }),
      { ...dlEnv() } as never,
      { catalogue, verifyAccess: async () => ({ subject: 'admin@x.test', email: 'admin@x.test', claims: {} }), sendLinks: async (a) => { sent.push(a); } },
    );
    expect(res.status).toBe(200);
    expect(sent[0].links.map((l) => l.label)).toEqual(['Now.pdf']);
  });
});

describe('owner email', () => {
  it('names the files the buyer was sent, or says none', () => {
    const base = {
      orderId: 'o', musical: 'M', productName: 'P', school: 'S', buyerEmail: 'b@x.test', performances: 2, datesAndVenue: null,
      amountCents: 100, catalogueTotalCents: 100, licence: null, paymentUrl: null,
    };
    expect(renderOwnerEmail({ ...base, files: ['A.pdf', 'B.zip'] }).text).toContain('Files sent: A.pdf, B.zip');
    expect(renderOwnerEmail({ ...base, files: [] }).text).toContain('Files sent: none');
    expect(renderOwnerEmail(base).text).not.toContain('Files sent');
  });
});
