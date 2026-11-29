import { resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import type { Catalogue } from '../../src/lib/catalogue';
import { createPendingOrder, getLicence, type D1Database } from '../../src/lib/db';
import { fulfilOrder, type FulfilmentJob, type FulfilmentStep } from '../../src/lib/fulfilment';
import { downloadLinksStep, fulfilmentSteps, licencePdfStep, loadSignature } from '../../src/lib/fulfilment-steps';
import {
  BOTTOM, LABEL_W, LICENCE_TEXT, LICENCE_WEBSITE, MARGIN, MAX_FIELD_CHARS, MAX_PAGES, PAGE_H, PAGE_W,
  conditionText, formatLicenceDate, licencePerformanceCount, limitField, renderLicencePdf,
  renderLicencePdfWithLayout, wrapText, type LicencePdfInput,
} from '../../src/lib/licence-pdf';
import { fillLicenceWording } from '../../src/lib/licence-wording';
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
const MAX = catalogue.licence.maxPerformances;
const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
/** The conditions as a licence of `n` performances prints them. */
const printed = (n: number) => CONDITIONS.map((c) => fillLicenceWording(c, n));

const base = (over: Partial<LicencePdfInput> = {}): LicencePdfInput => ({
  licenceNumber: 'EP-2026-0007', musicalTitle: 'The Prize', schoolName: 'Test Primary School',
  performances: 2, performanceDetails: '12 and 13 June, school hall', issuedAt: '2026-11-23T01:02:03.000Z',
  expiresAt: '2028-05-23T01:02:03.000Z', conditions: CONDITIONS,
  business: { legalName: 'EPmusic', abn: '' }, contact: { email: 'epmusicmail@gmail.com' },
  options: { performanceCount: true, includedPerformances: 2 },
  ...over,
});
const textOf = async (over: Partial<LicencePdfInput> = {}) => norm(pdfText(await renderLicencePdf(base(over))));

describe('renderLicencePdf', () => {
  it('produces a PDF of one or two pages', async () => {
    const bytes = await renderLicencePdf(base());
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    const pages = (await PDFDocument.load(bytes)).getPageCount();
    expect(pages).toBeGreaterThanOrEqual(1);
    expect(pages).toBeLessThanOrEqual(MAX_PAGES);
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

  it('text layer holds the number, school, title, issue and expiry dates and every condition (with curly quotes)', async () => {
    const text = await textOf();
    expect(text).toContain(LICENCE_TEXT.title);
    expect(text).toContain('EP-2026-0007');
    expect(text).toContain('Test Primary School');
    expect(text).toContain('The Prize');
    expect(text).toContain(formatLicenceDate('2028-05-23T01:02:03.000Z'));
    expect(text).toContain('23 May 2028');
    expect(text).toContain('23 November 2026');
    expect(CONDITIONS.some((c) => c.includes('“') && c.includes('”'))).toBe(true);
    for (const c of printed(2)) expect(text, c).toContain(norm(c));
  });

  it('follows the template: title, fields, note, musical, issued by, contact lines, conditions in order', async () => {
    const text = await textOf();
    const order = [
      LICENCE_TEXT.title, LICENCE_TEXT.school, 'Test Primary School', LICENCE_TEXT.dates, LICENCE_TEXT.venue,
      LICENCE_TEXT.issued, LICENCE_TEXT.expires, LICENCE_TEXT.missingNote, LICENCE_TEXT.musical, 'The Prize',
      LICENCE_TEXT.licenceNumber, LICENCE_TEXT.issuedBy, 'EPmusic', LICENCE_TEXT.email, 'epmusicmail@gmail.com',
      LICENCE_TEXT.website, LICENCE_WEBSITE, LICENCE_TEXT.conditionsHeading,
      ...printed(2).flatMap((c, i) => [`${i + 1}.`, c]),
    ].map(norm);
    let at = 0;
    for (const piece of order) {
      const i = text.indexOf(piece, at);
      expect(i, `"${piece}" after position ${at}`).toBeGreaterThanOrEqual(0);
      at = i + piece.length;
    }
    // the template's own wording, verbatim
    expect(LICENCE_TEXT.title).toBe('PERFORMING RIGHTS LICENCE');
    expect(LICENCE_TEXT.missingNote).toBe('*Any missing information from the table above must be communicated to EPmusic prior to your first performance.');
    expect(LICENCE_TEXT.conditionsHeading).toBe('Conditions of this performing rights licence:');
    expect(LICENCE_WEBSITE).toBe('www.epmusic.com.au');
  });

  it('the conditions are the template wording: 17, numbered, TWO and TWICE for a standard licence', async () => {
    expect(CONDITIONS).toHaveLength(17);
    const text = await textOf();
    expect(text).toContain('give TWO performances of the above-named musical;');
    expect(text).toContain('perform the above-named musical TWICE to a non-paying or paying audience of up to 800 people;');
    expect(text).toContain('If you are planning to give more than TWO performances of this musical');
    expect(text).toContain('Licences are issued to the school, not to individual teachers, and may not be transferred to another school, even if staff move between schools.');
    expect(text).toContain('The endorsement “Produced in association with EPmusic” OR “An EPmusic Musical” must be displayed');
    expect(text).toContain('record the performance and sell copies without royalty payments applying;');
    expect(text).not.toContain('sell the DVDs');
  });

  // The number words come from the licence's real performance count: 2 up to the settings maximum.
  const WORDS: Record<number, [string, string]> = {
    2: ['TWO', 'TWICE'], 3: ['THREE', 'THREE TIMES'], 4: ['FOUR', 'FOUR TIMES'], 5: ['FIVE', 'FIVE TIMES'], 6: ['SIX', 'SIX TIMES'],
  };
  it.each(Object.keys(WORDS).map(Number))('a licence for %i performances says the right words', async (n) => {
    const [num, times] = WORDS[n];
    const text = await textOf({ performances: n });
    expect(text).toContain(`give ${num} performances of the above-named musical;`);
    expect(text).toContain(`perform the above-named musical ${times} to a non-paying`);
    expect(text).toContain(`give more than ${num} performances of this musical`);
    expect(text).toContain(`${LICENCE_TEXT.performances} ${n} `);
    if (n !== 2) { expect(text).not.toContain('TWICE'); expect(text).not.toContain('TWO performances'); }
    for (const c of printed(n)) expect(text, c).toContain(norm(c));
  });

  it('the settings maximum is covered by the table above', () => {
    expect(MAX).toBeLessThanOrEqual(Math.max(...Object.keys(WORDS).map(Number)));
    expect(MAX).toBeGreaterThanOrEqual(2);
  });

  it('never prints "INSERT NUMBER", whatever the conditions or the count', async () => {
    const legacy = [...CONDITIONS, 'Old wording: perform it (INSERT NUMBER) times, more than (INSERT NUMBER) performances.'];
    for (const n of [0, 1, 2, 3, MAX, 99, Number.NaN]) {
      for (const conditions of [CONDITIONS, legacy]) {
        const text = await textOf({ performances: n, conditions });
        expect(text).not.toContain('INSERT NUMBER');
        expect(text).not.toMatch(/\{(PERFORMANCES|TIMES|NUMBER)\}/);
      }
    }
    expect(CONDITIONS.join(' ')).not.toContain('INSERT NUMBER');
  });

  it('the count falls back to the included count, then to two, when the licence has none', async () => {
    expect(licencePerformanceCount({ performances: 3, options: { performanceCount: true } })).toBe(3);
    expect(licencePerformanceCount({ performances: 0, options: { performanceCount: true, includedPerformances: 4 } })).toBe(4);
    expect(licencePerformanceCount({ performances: 0, options: { performanceCount: true } })).toBe(2);
    expect(conditionText('give {PERFORMANCES}', 3)).toBe('give THREE performances');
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

  it('dates and venue: what the buyer entered is printed; otherwise two clear blank lines', async () => {
    const entered = await textOf();
    expect(entered).toContain('12 and 13 June, school hall');
    expect(entered).toContain(LICENCE_TEXT.dates);
    expect(entered).toContain(LICENCE_TEXT.venue);
    for (const none of [null, undefined, '', '   ']) {
      const t = await textOf({ performanceDetails: none });
      expect(t).toContain(`${LICENCE_TEXT.dates} ${LICENCE_TEXT.venue} ${LICENCE_TEXT.issued}`);
      expect(t).not.toContain('school hall');
    }
    // blank fields are drawn as rules to write on: more drawn lines than the filled version
    const blank = await renderLicencePdf(base({ performanceDetails: null }));
    const filled = await renderLicencePdf(base());
    expect(Buffer.from(blank).equals(Buffer.from(filled))).toBe(false);
  });

  it('C-17: dates and venue are two answers, one labelled row each; a missing one keeps its blank line', async () => {
    const both = await textOf({ performanceDetails: 'Dates: 3 June. Venue: The hall', performanceDates: '3 June', performanceVenue: 'The hall' });
    expect(both).toContain(`${LICENCE_TEXT.dates} 3 June ${LICENCE_TEXT.venue} The hall ${LICENCE_TEXT.issued}`);
    // The combined text is only the fallback: it is not printed when the separate answers exist.
    expect(both).not.toContain('Dates: 3 June');
    const onlyDates = await textOf({ performanceDates: '3 June', performanceVenue: null, performanceDetails: 'Dates: 3 June' });
    expect(onlyDates).toContain(`${LICENCE_TEXT.dates} 3 June ${LICENCE_TEXT.venue} ${LICENCE_TEXT.issued}`);
    const onlyVenue = await textOf({ performanceDates: null, performanceVenue: 'The hall', performanceDetails: 'Venue: The hall' });
    expect(onlyVenue).toContain(`${LICENCE_TEXT.dates} ${LICENCE_TEXT.venue} The hall ${LICENCE_TEXT.issued}`);
  });

  it('C-17: an order made before the questions were split keeps its one entry across both rows', async () => {
    const old = await textOf({ performanceDates: null, performanceVenue: null, performanceDetails: '12 and 13 June, school hall' });
    expect(old).toContain(`${LICENCE_TEXT.dates} ${LICENCE_TEXT.venue} 12 and 13 June, school hall ${LICENCE_TEXT.issued}`);
    const none = await textOf({ performanceDates: '  ', performanceVenue: '', performanceDetails: null });
    expect(none).toContain(`${LICENCE_TEXT.dates} ${LICENCE_TEXT.venue} ${LICENCE_TEXT.issued}`);
  });

  it('C-17: long answers wrap inside the margins like any other field', async () => {
    const long = 'Riverside Community Hall, 14 Long Street, Springfield. '.repeat(4);
    const { layout } = await renderLicencePdfWithLayout(base({ performanceDates: long, performanceVenue: long }));
    for (const t of layout.texts) expect(t.x + t.width).toBeLessThanOrEqual(PAGE_W - MARGIN + 0.5);
  });

  it('other fields: performance count follows the setting; ABN, amends, contact and musical', async () => {
    const on = await textOf();
    expect(on).toContain(`${LICENCE_TEXT.performances} 2`);
    expect(on).not.toContain(LICENCE_TEXT.abn);
    expect(on).not.toContain(LICENCE_TEXT.amends);
    expect(on).toContain(`${LICENCE_TEXT.email} epmusicmail@gmail.com`);
    expect(on).toContain(`${LICENCE_TEXT.website} ${LICENCE_WEBSITE}`);
    expect(await textOf({ options: { performanceCount: false } })).not.toContain(LICENCE_TEXT.performances);
    expect(await textOf({ business: { legalName: 'EPmusic', abn: '12 345 678 901' } })).toContain('ABN 12 345 678 901');
    expect(await textOf({ amendsLicenceNumber: 'EP-2026-0001' })).toContain(`${LICENCE_TEXT.amends} EP-2026-0001`);
    expect(await textOf({ contact: { email: '', website: 'example.test' } })).not.toContain(LICENCE_TEXT.email);
    expect(await textOf({ contact: { email: 'a@b.test', website: 'example.test' } })).toContain(`${LICENCE_TEXT.website} example.test`);
    // unknown musical (Wix-era extra licence): the template's field is there, blank
    expect(await textOf({ musicalTitle: '' })).toContain(`${LICENCE_TEXT.musical} ${LICENCE_TEXT.licenceNumber} EP-2026-0007`);
    expect(on).toContain(`${LICENCE_TEXT.musical} The Prize ${LICENCE_TEXT.licenceNumber} EP-2026-0007`);
  });

  it('the wordmark and palette are on the page (selectable text, teal bands)', async () => {
    const bytes = await renderLicencePdf(base());
    expect(pdfText(bytes)).toContain(LICENCE_TEXT.wordmark);
    const raw = Buffer.from(bytes).toString('latin1');
    const streams = [...raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].flatMap((m) => {
      try { return [inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1')]; } catch { return []; }
    }).join('\n');
    const fills = [...streams.matchAll(/([\d.]+) ([\d.]+) ([\d.]+) rg/g)].map((m) => [m[1], m[2], m[3]].map((v) => Math.round(Number(v) * 255)));
    for (const colour of ['#2b7c74', '#0f4a49', '#eef5f1', '#111111']) {
      const want = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16));
      expect(fills.some((f) => f.every((v, i) => v === want[i])), colour).toBe(true);
    }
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

  it('embeds a PNG signature (with its caption), and a broken image prints none', async () => {
    const png = Uint8Array.from(Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
    const plain = await renderLicencePdf(base());
    const withSig = await renderLicencePdf(base({ signature: { bytes: png, format: 'png' } }));
    expect(withSig.length).toBeGreaterThan(plain.length);
    const broken = await renderLicencePdf(base({ signature: { bytes: new Uint8Array([1, 2, 3]), format: 'png' } }));
    expect(Buffer.from(broken).equals(Buffer.from(plain))).toBe(true);
    expect(pdfText(plain)).not.toContain(LICENCE_TEXT.signature);
    expect(pdfText(withSig)).toContain(LICENCE_TEXT.signature);
  });
});

describe('layout limits', () => {
  const longWord = 'W'.repeat(120);
  const cases: Record<string, Partial<LicencePdfInput>> = {
    'a normal licence': {},
    'a long venue': { performanceDetails: `${'Riverside Community Hall, 14 Long Street, Springfield. '.repeat(20)}` },
    'a long school name': { schoolName: 'The Very Reverend Doctor Somebody Memorial Catholic Primary School and Early Learning Centre of the Greater Springfield Region '.repeat(2) },
    'a long musical title': { musicalTitle: 'A Very Long Musical Title That Keeps Going '.repeat(6) },
    'unbroken words wider than a column': { schoolName: longWord, performanceDetails: longWord.repeat(3), musicalTitle: longWord },
    'everything long, three performances amended': {
      schoolName: 'S '.repeat(150), performanceDetails: 'v '.repeat(400), musicalTitle: 'M '.repeat(100),
      amendsLicenceNumber: 'EP-2026-0001', business: { legalName: 'EPmusic', abn: '12 345 678 901' }, performances: 3,
    },
  };
  for (const [name, over] of Object.entries(cases)) {
    it(`${name}: at most ${MAX_PAGES} pages and no text outside the margins`, async () => {
      const { bytes, layout } = await renderLicencePdfWithLayout(base(over));
      expect(layout.pages).toBeLessThanOrEqual(MAX_PAGES);
      expect((await PDFDocument.load(bytes)).getPageCount()).toBe(layout.pages);
      for (const t of layout.texts) {
        expect(t.x, t.text).toBeGreaterThanOrEqual(MARGIN - 0.01);
        expect(t.x + t.width, t.text).toBeLessThanOrEqual(PAGE_W - MARGIN + 0.01);
        expect(t.y + t.size, t.text).toBeLessThanOrEqual(PAGE_H);
        if (!t.text.includes(`${LICENCE_TEXT.page} `)) expect(t.y, t.text).toBeGreaterThanOrEqual(BOTTOM);
      }
      // nothing is dropped: every condition is printed in full
      const text = norm(pdfText(bytes));
      for (const c of printed(over.performances ?? 2)) expect(text, c).toContain(norm(c));
    });
  }

  it('long text wraps rather than being cut: school and venue appear in full', async () => {
    const school = 'Springfield Memorial Catholic Primary School and Early Learning Centre';
    const venue = 'Riverside Community Hall, 14 Long Street, Springfield, on 14 and 15 August 2026, evening sessions only';
    const lines = pdfPageLines(await renderLicencePdf(base({ schoolName: school, performanceDetails: venue }))).flat();
    expect(lines.length).toBeGreaterThan(0);
    const text = norm(lines.join(' '));
    expect(text).toContain(school);
    expect(text).toContain(venue);
    const { layout } = await renderLicencePdfWithLayout(base({ schoolName: school, performanceDetails: venue }));
    expect(layout.texts.filter((t) => t.text.includes('Riverside') || t.text.includes('sessions only')).length).toBeGreaterThanOrEqual(2);
  });

  it('buyer-entered fields are limited to a stated size (with an ellipsis), never silently', () => {
    const long = 'x'.repeat(MAX_FIELD_CHARS + 50);
    const cut = limitField(long);
    expect(cut.length).toBe(MAX_FIELD_CHARS);
    expect(cut.endsWith('…')).toBe(true);
    expect(limitField('  short   text ')).toBe('short text');
  });

  it('wrapText: every line fits, words are kept whole, a too-wide word is broken, and there is always a line', async () => {
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    const sentence = 'the quick brown fox jumps over the lazy dog and keeps running across the field';
    const lines = wrapText(sentence, font, 11, 150);
    expect(lines.length).toBeGreaterThan(2);
    for (const l of lines) expect(font.widthOfTextAtSize(l, 11)).toBeLessThanOrEqual(150);
    expect(lines.join(' ')).toBe(sentence);
    const broken = wrapText('M'.repeat(60), font, 11, 100);
    expect(broken.length).toBeGreaterThan(1);
    for (const l of broken) expect(font.widthOfTextAtSize(l, 11)).toBeLessThanOrEqual(100);
    expect(broken.join('')).toBe('M'.repeat(60));
    expect(wrapText('', font, 11, 100)).toEqual(['']);
  });

  it('every field label fits its column', async () => {
    const bold = await (await PDFDocument.create()).embedFont(StandardFonts.HelveticaBold);
    for (const l of [LICENCE_TEXT.school, LICENCE_TEXT.dates, LICENCE_TEXT.venue, LICENCE_TEXT.issued, LICENCE_TEXT.expires,
      LICENCE_TEXT.musical, LICENCE_TEXT.licenceNumber, LICENCE_TEXT.performances, LICENCE_TEXT.amends]) {
      expect(bold.widthOfTextAtSize(l, 8.5), l).toBeLessThanOrEqual(LABEL_W - 8);
    }
  });

  it('a standard licence takes two pages, the second starting with a numbered condition', async () => {
    const { layout } = await renderLicencePdfWithLayout(base());
    expect(layout.pages).toBe(2);
    const text2 = layout.texts.filter((t) => t.page === 2).map((t) => t.text);
    expect(text2.some((t) => /^\d+\.$/.test(t))).toBe(true);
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
    for (const c of printed(2)) expect(text).toContain(norm(c)); // the order is for two performances: TWO and TWICE
    expect(text).toContain('epmusicmail@gmail.com');
    expect(text).not.toContain('INSERT NUMBER');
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
    // the amended licence is for the three extra performances bought: its conditions say so
    expect(text).toContain('give THREE performances of the above-named musical;');
    expect(text).toContain('THREE TIMES');
    expect(text).not.toContain('INSERT NUMBER');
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
