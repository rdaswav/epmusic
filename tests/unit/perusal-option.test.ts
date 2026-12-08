// C-18: perusal scripts as a buy option on each musical's page; the generic perusal product and the extra-licence
// product hidden from the buy page (but still sold by checkout). Catalogue flag, mapping, which musicals show the
// option, the explanation read from content, checkout with the fixed musical, and the licence line unchanged.
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import { hiddenProductPaths, hiddenProductSkus } from '../../scripts/lib/hidden-products.mjs';
import type { Catalogue } from '../../src/lib/catalogue';
import { buildCheckout, CheckoutFieldErrors, CHECKOUT_TEXT } from '../../src/lib/checkout';
import {
  BUY_PERUSAL_LABEL_DEFAULT, perusalExplanation, perusalFor, perusalOptions,
} from '../../src/lib/perusal-options';

const root = resolve(__dirname, '../..');
const catalogue = buildCatalogue(root) as Catalogue;
const perusal = Object.values(catalogue.products).find((p) => p.kind === 'perusal')!;
const licence = Object.values(catalogue.products).find((p) => p.kind === 'licence')!;
const packages = Object.values(catalogue.products).filter((p) => p.kind === 'package');
const opts = { siteUrl: 'https://example.test/', orderId: '11111111-1111-4111-8111-111111111111' };
const A = { school: 'Test Primary School', contactName: 'Jo Citizen', email: 'jo@school.example', state: 'vic', howHeard: 'google' };
const musicals = readdirSync(join(root, 'content/musicals')).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, ''));

const split = (file: string) => {
  const m = readFileSync(file, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)!;
  return { fm: parse(m[1]!) as Record<string, any>, body: m[2]!.trim() };
};

/** The shape the pages receive from Tina for the perusal product (mapping with the musical documents resolved). */
const doc = (over: Record<string, unknown> = {}) => ({
  kind: 'perusal', available: true,
  perusalScripts: (perusal.perusalScripts ?? []).map((e) => ({ musical: { title: e.musicalTitle, _sys: { filename: e.musical } }, file: e.file })),
  ...over,
});

describe('hideFromBuyPage: content and catalogue', () => {
  it('is set on exactly the perusal product and the extra licence product', () => {
    expect(hiddenProductSkus(root).sort()).toEqual([licence.sku, perusal.sku].sort());
    expect(hiddenProductPaths(root).sort()).toEqual([`/product-page/${licence.sku}`, `/product-page/${perusal.sku}`].sort());
    expect(split(join(root, `content/products/${perusal.sku}.md`)).fm.hideFromBuyPage).toBe(true);
    expect(split(join(root, `content/products/${licence.sku}.md`)).fm.hideFromBuyPage).toBe(true);
  });

  it('is optional: no other product carries it', () => {
    for (const p of Object.values(catalogue.products).filter((x) => x.sku !== perusal.sku && x.sku !== licence.sku)) {
      expect(split(join(root, `content/products/${p.sku}.md`)).fm.hideFromBuyPage, p.sku).toBeUndefined();
    }
  });

  it('is not carried into the catalogue: both products are still available and priced, so checkout sells them', () => {
    for (const p of [perusal, licence]) {
      expect(p.available).toBe(true);
      expect(p.unitAmount).toBeGreaterThan(0);
      expect(p).not.toHaveProperty('hideFromBuyPage');
    }
    expect(licence.conditions!.length).toBeGreaterThan(0); // the conditions text every licence PDF prints
  });

  it('the Tina schema has the optional field (not required) and the settings label', () => {
    const products = readFileSync(join(root, 'tina/collections/products.ts'), 'utf8');
    expect(products).toMatch(/type: 'boolean', name: 'hideFromBuyPage'(?!.*required)/);
    expect(readFileSync(join(root, 'tina/collections/settings.ts'), 'utf8')).toContain("text('buyPerusalLabel'");
  });

  it('a hidden product with a typo (not true) stays listed; the list is read from the front matter only', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hide18-'));
    try {
      cpSync(join(root, 'content/products'), join(dir, 'content/products'), { recursive: true });
      const f = join(dir, 'content/products', `${perusal.sku}.md`);
      writeFileSync(f, readFileSync(f, 'utf8').replace('hideFromBuyPage: true', 'hideFromBuyPage: "yes"'));
      expect(hiddenProductSkus(dir)).toEqual([licence.sku]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('the catalogue still builds with the flag set (it is ignored there)', () => {
    expect(Object.keys(catalogue.products)).toContain(perusal.sku);
    expect(Object.keys(catalogue.products)).toContain(licence.sku);
  });
});

describe('which musicals show the perusal option', () => {
  it('only a musical with a mapped PDF: today The Talent Show, When I Grow Up and The Christmas Story', () => {
    const shown = musicals.filter((m) => perusalFor(doc(), m));
    expect(shown.sort()).toEqual(['christmasmusical', 'the-talent-show', 'whenigrowup']);
    expect(perusalFor(doc(), 'the-talent-show')).toEqual({ slug: 'the-talent-show', title: 'The Talent Show' });
    for (const m of ['the-prize', 'itsajungleoutthere']) expect(perusalFor(doc(), m), m).toBeUndefined();
    expect(perusalFor(doc(), 'christmasmusical')).toEqual({ slug: 'christmasmusical', title: 'The Christmas Story' });
  });

  it('a musical appears automatically once its PDF is mapped', () => {
    const more = doc();
    (more.perusalScripts as any[]).push({ musical: { title: 'The Prize', _sys: { filename: 'the-prize' } }, file: 'The Prize - Perusal Script.pdf' });
    expect(perusalFor(more, 'the-prize')).toEqual({ slug: 'the-prize', title: 'The Prize' });
  });

  it('no option without a file name, without the product, when unavailable, for another kind, or without a slug', () => {
    const noFile = doc({ perusalScripts: [{ musical: { title: 'The Prize', _sys: { filename: 'the-prize' } }, file: ' ' }] });
    expect(perusalFor(noFile, 'the-prize')).toBeUndefined();
    expect(perusalFor(null, 'the-talent-show')).toBeUndefined();
    expect(perusalFor(doc({ available: false }), 'the-talent-show')).toBeUndefined();
    expect(perusalFor(doc({ kind: 'package' }), 'the-talent-show')).toBeUndefined();
    expect(perusalFor(doc(), undefined)).toBeUndefined();
    expect(perusalFor(doc(), '')).toBeUndefined();
  });

  it('is the same mapping the buy page options and the catalogue use', () => {
    expect(perusalOptions(doc()).map((o) => o.slug)).toEqual((perusal.perusalScripts ?? []).map((e) => e.musical));
  });

  it('the button wording has a built-in default', () => {
    expect(BUY_PERUSAL_LABEL_DEFAULT).toBe('Buy perusal script');
  });
});

describe('the explanation is read from the product content', () => {
  const { body } = split(join(root, `content/products/${perusal.sku}.md`));
  const ast = (...texts: string[]) => ({ children: [{ type: 'p', children: texts.map((text) => ({ type: 'text', text })) }] });

  it('returns the sentence about the cost being subtracted, word for word', () => {
    const want = body.match(/[^.]*subtracted[^.]*\./)![0].trim();
    expect(want).toMatch(/^The cost of the perusal copy will be subtracted from\s+your total/);
    expect(perusalExplanation(ast(body))).toBe(want);
    expect(perusalExplanation(body)).toBe(want);
    expect(want).toContain('\u00a0'); // kept as the client wrote it (a non-breaking space inside the sentence)
  });

  it('copes with marks and links splitting the sentence, and with extra paragraphs', () => {
    const rich = {
      children: [
        { type: 'p', children: [{ type: 'text', text: 'First sentence here. The cost will be ' }, { type: 'a', url: '/x', children: [{ type: 'text', text: 'subtracted' }] }, { type: 'text', text: ' from your total.' }] },
        { type: 'p', children: [{ type: 'text', text: 'Another one.' }] },
      ],
    };
    expect(perusalExplanation(rich)).toBe('The cost will be subtracted from your total.');
  });

  it('is empty when the editor has removed that sentence, or there is no body', () => {
    expect(perusalExplanation(ast('Perusal copies are available. A link is emailed.'))).toBe('');
    expect(perusalExplanation(null)).toBe('');
    expect(perusalExplanation(undefined)).toBe('');
    expect(perusalExplanation({})).toBe('');
  });
});

describe('checkout: the perusal script bought from a musical page', () => {
  it('accepts the fixed musical, takes price and name from the catalogue, asks the reduced answers only', () => {
    const r = buildCheckout({ ...A, sku: perusal.sku, musical: 'the-talent-show' }, catalogue, opts);
    expect(r.perusalMusical).toBe('the-talent-show');
    const line = (r.params.line_items as any[])[0];
    expect(line.price_data.unit_amount).toBe(perusal.unitAmount);
    expect(line.price_data.product_data).toEqual({ name: perusal.name, description: 'The Talent Show' });
    expect(r.params.metadata).toMatchObject({ sku: perusal.sku, perusalMusical: 'the-talent-show' });
    expect(r.answers.performanceDates).toBeNull();
    expect(r.answers.performanceVenue).toBeNull();
    expect(r.amountTotal).toBe(perusal.unitAmount);
  });

  it('a buyer who cancels returns to that musical\'s perusal block', () => {
    const r = buildCheckout({ ...A, sku: perusal.sku, musical: 'whenigrowup' }, catalogue, opts);
    expect(r.params.cancel_url).toBe('https://example.test/whenigrowup/#perusal');
  });

  it('refuses an unmapped, tampered or missing musical with a field message', () => {
    for (const musical of ['the-prize', 'itsajungleoutthere', 'The Talent Show', '../the-talent-show', 'the-talent-show/', 'x'.repeat(200)]) {
      try {
        buildCheckout({ ...A, sku: perusal.sku, musical }, catalogue, opts);
        throw new Error(`accepted ${musical}`);
      } catch (e) {
        expect(e, musical).toBeInstanceOf(CheckoutFieldErrors);
        expect((e as CheckoutFieldErrors).errors.musical, musical).toBe(CHECKOUT_TEXT.musicalUnavailable);
      }
    }
    expect(() => buildCheckout({ ...A, sku: perusal.sku }, catalogue, opts)).toThrow(CHECKOUT_TEXT.chooseMusical);
  });

  it('a musical drops out of checkout the moment it is unmapped (its page shows nothing, the server refuses)', () => {
    const c = structuredClone(catalogue);
    c.products[perusal.sku]!.perusalScripts = c.products[perusal.sku]!.perusalScripts!.filter((e) => e.musical !== 'the-talent-show');
    expect(() => buildCheckout({ ...A, sku: perusal.sku, musical: 'the-talent-show' }, c, opts)).toThrow(CheckoutFieldErrors);
    expect(buildCheckout({ ...A, sku: perusal.sku, musical: 'whenigrowup' }, c, opts).perusalMusical).toBe('whenigrowup');
  });

  it('the hidden products are still sold: a package with 4 performances adds the licence line (2 extra at 35.00)', () => {
    const r = buildCheckout({ ...A, sku: packages[0]!.sku, performances: 4 }, catalogue, opts);
    const lines = r.params.line_items as any[];
    expect(lines).toHaveLength(2);
    expect(lines[1].quantity).toBe(2);
    expect(lines[1].price_data.unit_amount).toBe(licence.unitAmount);
    expect(lines[1].price_data.unit_amount).toBe(3500);
    expect(lines[1].price_data.product_data.name).toBe(licence.name);
    expect(r.items.at(-1)).toEqual({ sku: licence.sku, quantity: 2, unitAmount: 3500 });
    expect(r.performances).toBe(4);
    expect(r.params.metadata).toMatchObject({ performances: '4', includedPerformances: '2' });
    expect(r.params.cancel_url).toBe(`https://example.test/product-page/${packages[0]!.sku}`);
  });

  it('the extra licence product can still be bought by sku (the invoice and licence flows are unchanged)', () => {
    const r = buildCheckout({ ...A, sku: licence.sku, performances: 3 }, catalogue, opts);
    expect(r.amountTotal).toBe(3 * licence.unitAmount);
    expect(r.performances).toBe(3);
  });
});

describe('buy list rows: one perusal row per mapped musical, linking to its perusal block', () => {
  it('the hrefs the buy page builds are the musical pages with the #perusal anchor', () => {
    const rows = musicals.filter((m) => perusalFor(doc(), m)).map((m) => `/${m}/#perusal`);
    expect(rows).toEqual(expect.arrayContaining(['/the-talent-show/#perusal', '/whenigrowup/#perusal', '/christmasmusical/#perusal']));
    expect(rows).toHaveLength(3);
  });

  it('every mapped musical has a page with that slug (so the link and the cancel address resolve)', () => {
    for (const e of perusal.perusalScripts ?? []) expect(musicals).toContain(e.musical);
  });
});
