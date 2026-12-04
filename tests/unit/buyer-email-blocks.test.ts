// Issue #34: the bonus blocks in the buyer email: workshops (Victoria only), choreography videos, show details, help.
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import type { Catalogue } from '../../src/lib/catalogue';
import { EMAIL_TEXT, renderBuyerEmail, renderCartBuyerEmail } from '../../src/lib/email';
import { choreoOffersFor, workshopsUrlFor } from '../../src/lib/fulfilment-steps';

const catalogue = buildCatalogue(resolve(__dirname, '../..')) as Catalogue;
const prods = Object.values(catalogue.products);
const pkg = prods.find((p) => p.kind === 'package' && p.musical === 'whenigrowup')!;
const choreo = prods.find((p) => p.kind === 'choreography' && p.musical === 'whenigrowup')!;
const xmas = prods.find((p) => p.kind === 'package' && p.musical === 'christmasmusical')!;
const job = (over: object = {}) => ({ order: { state: 'vic' }, product: pkg, lines: undefined, ctx: { catalogue, env: {} }, ...over }) as never;

const data = { orderId: 'o1', musical: 'When I Grow Up', school: 'S', licence: { number: 'EP-1', expiresAt: '2027-01-01T00:00:00Z' }, links: [], linksExpireAt: '2026-12-31T00:00:00Z', invoiceUrl: null };

describe('workshops and choreography offers', () => {
  it('only a Victorian order gets the workshops address, from the site address', () => {
    expect(workshopsUrlFor(job())).toBe('https://www.epmusic.com.au/workshops');
    expect(workshopsUrlFor(job({ ctx: { catalogue, env: { SITE_URL: 'https://shop.example.test/' } } }))).toBe('https://shop.example.test/workshops');
    for (const state of ['nsw', 'outside', null, undefined]) expect(workshopsUrlFor(job({ order: { state } }))).toBeNull();
  });

  it('a package of a musical with choreography offers its product page; none when it is bought too, or the musical has none', () => {
    expect(choreoOffersFor(job())).toEqual([{ musical: 'When I Grow Up', url: `https://www.epmusic.com.au/product-page/${choreo.sku}/` }]);
    expect(choreoOffersFor(job({ product: choreo }))).toEqual([]);
    expect(choreoOffersFor(job({ product: xmas }))).toEqual([]);
    const cart = job({ lines: [{ product: pkg }, { product: choreo }] });
    expect(choreoOffersFor(cart)).toEqual([]);
    expect(choreoOffersFor(job({ lines: [{ product: pkg }, { product: pkg }, { product: xmas }] })).length).toBe(1);
  });
});

describe('the buyer email', () => {
  it('shows each block only when it applies, in Elisa\'s words', () => {
    const all = renderBuyerEmail({ ...data, workshopsUrl: 'https://www.epmusic.com.au/workshops', choreoOffers: [{ musical: 'When I Grow Up', url: 'https://www.epmusic.com.au/product-page/x/' }] });
    for (const t of [EMAIL_TEXT.buyerWorkshopsNote, EMAIL_TEXT.buyerChoreoNote.replace('{musical}', 'When I Grow Up'), EMAIL_TEXT.buyerShowDetailsNote, EMAIL_TEXT.buyerHelpNote]) expect(all.text).toContain(t);
    expect(all.text).toContain('www.epmusic.com.au/workshops');
    expect(all.html).toContain('href="https://www.epmusic.com.au/product-page/x/"');
    const plain = renderBuyerEmail({ ...data, licence: null });
    expect(plain.text).not.toContain('Victoria');
    expect(plain.text).not.toContain('Choreography for');
    expect(plain.text).not.toContain('production dates');
    expect(plain.text).toContain(EMAIL_TEXT.buyerHelpNote);
  });

  it('the editor can reword each block', () => {
    const r = renderBuyerEmail({ ...data, workshopsUrl: 'https://x.test/w' }, { buyerWorkshopsNote: 'Workshops near you.', buyerHelpNote: 'Ask us anything.' });
    expect(r.text).toContain('Workshops near you.');
    expect(r.text).toContain('Ask us anything.');
  });

  it('a cart gets them once, after its products', () => {
    const items = [{ productName: 'Pack', musical: 'When I Grow Up', licence: data.licence, links: [] }];
    const r = renderCartBuyerEmail({ orderId: 'o', school: 'S', items, linksExpireAt: data.linksExpireAt, invoiceUrl: null, workshopsUrl: 'https://x.test/workshops', choreoOffers: [{ musical: 'When I Grow Up', url: 'https://x.test/p/' }] });
    expect(r.text.split(EMAIL_TEXT.buyerHelpNote).length).toBe(2);
    expect(r.text.indexOf('Pack')).toBeLessThan(r.text.indexOf(EMAIL_TEXT.buyerWorkshopsNote));
  });
});
