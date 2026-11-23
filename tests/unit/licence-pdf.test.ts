import { resolve } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import type { Catalogue } from '../../src/lib/catalogue';
import { createPendingOrder, getLicence, type D1Database } from '../../src/lib/db';
import { fulfilOrder, type FulfilmentJob, type FulfilmentStep } from '../../src/lib/fulfilment';
import { downloadLinksStep, fulfilmentSteps, licencePdfStep, loadSignature } from '../../src/lib/fulfilment-steps';
import {
  LICENCE_TEXT, conditionText, formatLicenceDate, renderLicencePdf, type LicencePdfInput,
} from '../../src/lib/licence-pdf';
import { licencePdfKey } from '../../src/lib/links';
import { resetDb } from './helpers/d1';
import { pdfPageLines, pdfText } from './helpers/pdf-text';

// The generated catalogue.json only exists after a build; tests inject the catalogue.
vi.mock('../../src/lib/catalogue', () => ({ getCatalogue: () => { throw new Error('use deps.catalogue'); } }));

const catalogue = buildCatalogue(resolve(__dirname, '../..')) as Catalogue;
const products = Object.values(catalogue.products);
const licProduct = products.find((p) => p.kind === 'licence')!;
const pkg = products.find((p) => p.kind === 'package' && p.sku.includes('prize'))!;
const CONDITIONS = licProduct.conditions!;
const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

const base = (over: Partial<LicencePdfInput> = {}): LicencePdfInput => ({
  licenceNumber: 'EP-2026-0007', musicalTitle: 'The Prize', schoolName: 'Test Primary School',
  performances: 2, performanceDetails: '12 and 13 June, school hall', issuedAt: '2026-11-23T01:02:03.000Z',
  expiresAt: '2028-05-23T01:02:03.000Z', conditions: CONDITIONS,
  business: { legalName: 'EPmusic', abn: '' },
  options: { performanceCount: true, datesAndVenue: false, includedPerformances: 2 },
  ...over,
});

describe('renderLicencePdf', () => {
  it('produces a PDF', async () => {
    const bytes = await renderLicencePdf(base());
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThanOrEqual(1);
  });

  it('is deterministic: same input, same bytes; dates follow the issue date', async () => {
    const a = await renderLicencePdf(base());
    const b = await renderLicencePdf(base());
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    const doc = await PDFDocument.load(a, { updateMetadata: false });
    expect(doc.getCreationDate()?.toISOString()).toBe('2026-11-23T01:02:03.000Z');
    expect(doc.getModificationDate()?.toISOString()).toBe('2026-11-23T01:02:03.000Z');
    const c = await renderLicencePdf(base({ licenceNumber: 'EP-2026-0008' }));
    expect(Buffer.from(a).equals(Buffer.from(c))).toBe(false);
  });

  it('text layer holds the number, school, title, expiry date and every condition (with curly quotes)', async () => {
    const text = norm(pdfText(await renderLicencePdf(base())));
    expect(text).toContain(LICENCE_TEXT.title);
    expect(text).toContain('EP-2026-0007');
    expect(text).toContain('Test Primary School');
    expect(text).toContain('The Prize');
    expect(text).toContain(formatLicenceDate('2028-05-23T01:02:03.000Z'));
    expect(text).toContain('23 May 2028');
    expect(text).toContain('23 November 2026');
    expect(CONDITIONS.some((c) => c.includes('“') && c.includes('”'))).toBe(true);
    for (const c of CONDITIONS) expect(text, c).toContain(norm(c));
  });

  it('prints "(INSERT NUMBER)" verbatim by default and fills it only when the option is on', async () => {
    expect(CONDITIONS.filter((c) => c.includes('(INSERT NUMBER)'))).toHaveLength(2);
    const off = norm(pdfText(await renderLicencePdf(base())));
    expect(off.split('(INSERT NUMBER)')).toHaveLength(3);
    const on = norm(pdfText(await renderLicencePdf(base({
      options: { performanceCount: true, datesAndVenue: false, includedPerformances: 2, fillInsertNumber: true },
    }))));
    expect(on).not.toContain('INSERT NUMBER');
    expect(on).toContain('perform the above-named musical 2 to a non-paying');
    expect(conditionText('x (INSERT NUMBER) y', { performanceCount: true, datesAndVenue: false, fillInsertNumber: true })).toBe('x (INSERT NUMBER) y');
  });

  it('paginates a long conditions list and numbers the pages', async () => {
    const long = Array.from({ length: 60 }, (_, i) => `Condition ${i + 1}: ${'the quick brown fox jumps over the lazy dog '.repeat(4)}`);
    const bytes = await renderLicencePdf(base({ conditions: long }));
    const pages = pdfPageLines(bytes);
    expect(pages.length).toBeGreaterThan(2);
    const text = norm(pdfText(bytes));
    for (const c of long) expect(text).toContain(norm(c));
    expect(text).toContain(`${LICENCE_TEXT.page} 1 ${LICENCE_TEXT.of} ${pages.length}`);
    expect(text).toContain(`${LICENCE_TEXT.page} ${pages.length} ${LICENCE_TEXT.of} ${pages.length}`);
  });

  it('fields follow the settings', async () => {
    const t = async (over: Partial<LicencePdfInput>) => norm(pdfText(await renderLicencePdf(base(over))));
    const on = await t({});
    expect(on).toContain(LICENCE_TEXT.performances);
    expect(on).not.toContain(LICENCE_TEXT.datesAndVenue);
    expect(on).not.toContain(LICENCE_TEXT.abn);
    expect(on).not.toContain(LICENCE_TEXT.amends);

    expect(await t({ options: { performanceCount: false, datesAndVenue: false } })).not.toContain(LICENCE_TEXT.performances);
    const dv = await t({ options: { performanceCount: true, datesAndVenue: true } });
    expect(dv).toContain(LICENCE_TEXT.datesAndVenue);
    expect(dv).toContain('12 and 13 June, school hall');
    // switched on but nothing supplied: no empty row
    expect(await t({ performanceDetails: ' ', options: { performanceCount: true, datesAndVenue: true } })).not.toContain(LICENCE_TEXT.datesAndVenue);
    expect(await t({ business: { legalName: 'EPmusic', abn: '12 345 678 901' } })).toContain('ABN 12 345 678 901');
    const am = await t({ amendsLicenceNumber: 'EP-2026-0001' });
    expect(am).toContain(`${LICENCE_TEXT.amends} EP-2026-0001`);
    expect(await t({ musicalTitle: '' })).toContain('EP-2026-0007 Licensee');
    expect(on).toContain('EP-2026-0007 Musical The Prize Licensee');
  });

  it('characters outside WinAnsi never throw', async () => {
    const bytes = await renderLicencePdf(base({
      schoolName: 'Šaint Zoë’s 学校 😀 Ωmega\u0000\tTab\nLine',
      musicalTitle: 'Café — “Naïve”',
      conditions: ['Emoji 😀 and kanji 学校 and “quotes” and – dashes — and ’apostrophes’ and ligature ﬁ'],
    }));
    const text = norm(pdfText(bytes));
    expect(text).toContain('Šaint Zoë’s');
    expect(text).toContain('“quotes” and – dashes — and ’apostrophes’');
    expect(text).toContain('Café — “Naïve”');
    expect(text).toContain('?');
  });

  it('embeds a PNG signature, and a broken image falls back to the line', async () => {
    const png = Uint8Array.from(Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
    const plain = await renderLicencePdf(base());
    const withSig = await renderLicencePdf(base({ signature: { bytes: png, format: 'png' } }));
    expect(withSig.length).toBeGreaterThan(plain.length);
    const broken = await renderLicencePdf(base({ signature: { bytes: new Uint8Array([1, 2, 3]), format: 'png' } }));
    expect(Buffer.from(broken).equals(Buffer.from(plain))).toBe(true);
    expect(pdfText(plain)).toContain(LICENCE_TEXT.signature);
  });
});

describe('loadSignature', () => {
  it('reads from ASSETS, rejects odd paths, and returns null when absent', async () => {
    const assets = {
      fetch: async (r: Request) => new Response(new Uint8Array([9, 9]), { status: new URL(r.url).pathname === '/uploads/sig.png' ? 200 : 404 }),
    };
    expect(await loadSignature('/uploads/sig.png', { ASSETS: assets })).toEqual({ bytes: new Uint8Array([9, 9]), format: 'png' });
    expect(await loadSignature('/uploads/other.jpg', { ASSETS: assets })).toBeNull();
    expect(await loadSignature('/uploads/../x.png', { ASSETS: assets })).toBeNull();
    expect(await loadSignature('/uploads/sig.gif', { ASSETS: assets })).toBeNull();
    expect(await loadSignature(undefined, { ASSETS: assets })).toBeNull();
    expect(await loadSignature('/uploads/sig.png', {})).toBeNull();
  });
});

// ---------------------------------------------------------------- step

let db: D1Database;
let r2: any;
let dispose: () => Promise<void>;
beforeAll(async () => {
  const proxy = await getPlatformProxy<{ DB: any; DELIVERABLES: any }>({ persist: false });
  db = proxy.env.DB;
  r2 = proxy.env.DELIVERABLES;
  dispose = proxy.dispose;
}, 60000);
afterAll(async () => { await dispose?.(); });
beforeEach(async () => { await resetDb(db); });

const NOW = new Date('2026-11-23T01:02:03.000Z');
const ENV = { DOWNLOAD_SIGNING_KEY: 'test-signing-key-0123456789abcdef-not-real', SITE_URL: 'https://shop.example.test' };

async function paidOrder(id: string, p = pkg, extra: Record<string, unknown> = {}) {
  await createPendingOrder(db, {
    id, stripeSessionId: `cs_test_${id}`, customerEmail: 'b@example.com', schoolName: 'Test Primary School',
    performances: p.kind === 'package' ? 2 : 3, items: [{ sku: p.sku, quantity: 1, unitAmount: p.unitAmount }],
    amountTotal: p.unitAmount,
  } as any);
  if (extra.existingLicenceNumber) {
    await db.prepare('UPDATE orders SET existing_licence_number = ? WHERE id = ?').bind(extra.existingLicenceNumber, id).run();
  }
  await db.prepare(`UPDATE orders SET status = 'paid' WHERE id = ?`).bind(id).run();
  return (await db.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first()) as any;
}

const ctx = (steps: readonly FulfilmentStep[], cat = catalogue) => ({
  db, catalogue: cat, steps, env: { ...ENV, DELIVERABLES: r2 }, event: { id: 'evt_1', type: 'checkout.session.completed' },
  now: () => NOW,
});

describe('licence-pdf step', () => {
  it('is ordered before download-links', () => {
    const names = fulfilmentSteps.map((s) => s.name);
    expect(names.indexOf('licence-pdf')).toBeGreaterThanOrEqual(0);
    expect(names.indexOf('licence-pdf')).toBeLessThan(names.indexOf('download-links'));
    expect(licencePdfStep.repeatable).toBe(true);
  });

  it('stores the PDF at licencePdfKey in R2, then download-links include it', async () => {
    const order = await paidOrder('ord_a');
    let seen: FulfilmentJob | undefined;
    const spy: FulfilmentStep = { name: 'spy', repeatable: true, run: async (j) => { seen = j; } };
    const res = await fulfilOrder(order, ctx([licencePdfStep, downloadLinksStep, spy]));
    expect(res.outcome).toBe('fulfilled');
    const key = licencePdfKey(res.order)!;
    expect(key).toBe(`licences/ord_a/${res.licenceNumber}.pdf`);
    const obj = await r2.get(key);
    expect(obj.httpMetadata.contentType).toBe('application/pdf');
    const stored = new Uint8Array(await obj.arrayBuffer());
    expect(new TextDecoder().decode(stored.slice(0, 5))).toBe('%PDF-');
    expect(Buffer.from(stored).equals(Buffer.from(seen!.outputs.licencePdf as Uint8Array))).toBe(true);
    expect(seen!.outputs.licencePdfKey).toBe(key);
    const links = (seen!.outputs.downloadLinks as { label: string }[]).map((l) => l.label);
    expect(links).toContain(`${res.licenceNumber}.pdf`);
    const text = norm(pdfText(stored));
    expect(text).toContain(res.licenceNumber!);
    expect(text).toContain('Test Primary School');
    expect(text).toContain(pkg.musicalTitle!);
    expect(text).toContain('23 May 2028'); // 18 months from the issue date
    for (const c of CONDITIONS) expect(text).toContain(norm(c));
  });

  it('issues exactly one PDF per licence, also on re-run (same bytes, same key)', async () => {
    const order = await paidOrder('ord_b');
    const puts: string[] = [];
    const counting = {
      ...ENV,
      DELIVERABLES: new Proxy(r2, {
        get: (t, k) => k === 'put'
          ? (key: string, ...a: any[]) => { puts.push(key); return t.put(key, ...a); }
          : typeof t[k] === 'function' ? t[k].bind(t) : t[k],
      }),
    };
    let failed = false;
    const flaky: FulfilmentStep = { name: 'email', run: async () => { if (!failed) { failed = true; throw new Error('boom'); } } };
    const c = { ...ctx([licencePdfStep, downloadLinksStep, flaky]), env: counting };
    await expect(fulfilOrder(order, c)).rejects.toThrow('boom');
    const listed1 = await r2.list({ prefix: 'licences/ord_b/' });
    expect(listed1.objects).toHaveLength(1);
    const firstBytes = Buffer.from(await (await r2.get(listed1.objects[0].key)).arrayBuffer());

    const again = await fulfilOrder((await db.prepare('SELECT * FROM orders WHERE id = ?').bind('ord_b').first()) as any, c);
    expect(again.outcome).toBe('fulfilled');
    expect(new Set(puts).size).toBe(1);
    expect(puts.length).toBe(2); // rendered on each attempt, overwriting the same key
    const listed = await r2.list({ prefix: 'licences/ord_b/' });
    expect(listed.objects).toHaveLength(1);
    expect(firstBytes.equals(Buffer.from(await (await r2.get(listed.objects[0].key)).arrayBuffer()))).toBe(true);
    expect((await db.prepare('SELECT COUNT(*) c FROM licences WHERE order_id = ?').bind('ord_b').first<{ c: number }>())!.c).toBe(1);

    // A fulfilled order is not run again at all.
    const third = await fulfilOrder(again.order, c);
    expect(third.outcome).toBe('already_fulfilled');
    expect(puts.length).toBe(2);
  });

  it('an additional licence amends the quoted licence and gets its musical title', async () => {
    const first = await fulfilOrder(await paidOrder('ord_c'), ctx([licencePdfStep]));
    const extra = await paidOrder('ord_d', licProduct, { existingLicenceNumber: first.licenceNumber });
    const res = await fulfilOrder(extra, ctx([licencePdfStep]));
    const lic = (await getLicence(db, res.licenceNumber!))!;
    expect(lic.amends_licence_number).toBe(first.licenceNumber);
    const obj = await r2.get(licencePdfKey(res.order)!);
    const text = norm(pdfText(new Uint8Array(await obj.arrayBuffer())));
    expect(text).toContain(`${LICENCE_TEXT.amends} ${first.licenceNumber}`);
    expect(text).toContain(pkg.musicalTitle!);
    expect(text).toContain(`${LICENCE_TEXT.performances} 3`);
  });

  it('does nothing for an order without a licence, and fails loudly with no bucket', async () => {
    const choreo = products.find((p) => p.kind === 'choreography')!;
    const res = await fulfilOrder(await paidOrder('ord_e', choreo), ctx([licencePdfStep]));
    expect(res.outcome).toBe('fulfilled');
    expect((await r2.list({ prefix: 'licences/ord_e/' })).objects).toHaveLength(0);
    const order = await paidOrder('ord_f');
    await expect(fulfilOrder(order, { ...ctx([licencePdfStep]), env: ENV })).rejects.toThrow('DELIVERABLES');
  });
});
