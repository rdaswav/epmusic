// C-20: cart requests (validation, the Stripe session for 1, 2 and 8 lines, metadata encode and decode, order lines).
// Pure: no DB, no Stripe. The webhook side is in cart-fulfilment.test.ts.
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import type { Catalogue } from '../../src/lib/catalogue';
import {
  CART_TEXT, cartItems, decodeCartMetadata, encodeCartMetadata, isCartRequest, MAX_CART_ITEMS, orderLines, resolveCart,
  CartMetadataError,
} from '../../src/lib/cart';
import { buildCheckout, CART_CANCEL_PATH, CheckoutFieldErrors, CheckoutInputError } from '../../src/lib/checkout';
import { STRIPE_METADATA } from '../../src/lib/checkout-form';
import { buildInvoiceRequest } from '../../src/lib/invoice-request';

const base = buildCatalogue(resolve(__dirname, '../..')) as Catalogue;
const all = Object.values(base.products);
const opts = { siteUrl: 'https://example.test/', orderId: '11111111-1111-4111-8111-111111111111' };
const pkgOf = (m: string) => all.find((p) => p.kind === 'package' && p.musical === m)!;
const choreoOf = (m: string) => all.find((p) => p.kind === 'choreography' && p.musical === m)!;
const perusal = all.find((p) => p.kind === 'perusal')!;
const licence = all.find((p) => p.kind === 'licence')!;
const prize = pkgOf('the-prize');
const talent = pkgOf('the-talent-show');
const jungleChoreo = choreoOf('itsajungleoutthere');
const packages = all.filter((p) => p.kind === 'package');
const choreos = all.filter((p) => p.kind === 'choreography');
const A = { school: 'Test Primary School', contactName: 'Jo Citizen', email: 'Jo@School.example', state: 'vic', howHeard: 'google' };
const clone = () => structuredClone(base);

/** Calls buildCheckout and returns the field errors and codes it throws (fails the test if it does not). */
function refused(raw: Record<string, unknown>, c: Catalogue = base) {
  try {
    buildCheckout(raw, c, opts);
  } catch (e) {
    expect(e).toBeInstanceOf(CheckoutFieldErrors);
    return { errors: (e as CheckoutFieldErrors).errors, codes: (e as CheckoutFieldErrors).codes ?? {} };
  }
  throw new Error('expected the cart to be refused');
}

describe('which shape a request is', () => {
  it('items without sku is a cart; a sku makes it the single-product request (items ignored)', () => {
    expect(isCartRequest({ items: [] })).toBe(true);
    expect(isCartRequest({ items: '[]' })).toBe(true);
    expect(isCartRequest({ sku: prize.sku, items: [{ sku: talent.sku }] })).toBe(false);
    expect(isCartRequest({ sku: prize.sku })).toBe(false);
    expect(isCartRequest({})).toBe(false);
    expect(isCartRequest({ items: '' })).toBe(false);
  });

  it('the single-product request is unchanged: same lines, metadata keys and cancel address', () => {
    const r = buildCheckout({ ...A, sku: prize.sku, performances: 4 }, base, opts);
    expect(r.cart).toBe(false);
    expect(r.items).toEqual([
      { sku: prize.sku, quantity: 1, unitAmount: prize.unitAmount },
      { sku: licence.sku, quantity: 2, unitAmount: licence.unitAmount },
    ]);
    const md = r.params.metadata as Record<string, string>;
    expect(md.items).toBeUndefined();
    expect(md.item_1).toBeUndefined();
    expect(r.params.cancel_url).toBe(`https://example.test/product-page/${prize.sku}`);
    // A tampered `items` beside the sku changes nothing.
    const t = buildCheckout({ ...A, sku: prize.sku, performances: 4, items: [{ sku: talent.sku }] }, base, opts);
    expect(t.params).toEqual(r.params);
  });
});

describe('cart validation (every path)', () => {
  it('an unreadable, empty or over-long cart', () => {
    expect(refused({ ...A, items: 'not json' }).codes).toEqual({ items: 'bad_items' });
    expect(refused({ ...A, items: { sku: prize.sku } as unknown as string }).codes).toEqual({ items: 'bad_items' });
    expect(refused({ ...A, items: [] })).toEqual({ errors: { items: CART_TEXT.empty }, codes: { items: 'empty' } });
    const nine = [...packages.filter((p) => p !== pkgOf('whenigrowup')), ...choreos, { sku: perusal.sku, musical: 'whenigrowup' }]
      .map((p: any) => ('kind' in p ? { sku: p.sku } : p));
    expect(nine).toHaveLength(9);
    expect(refused({ ...A, items: nine })).toEqual({ errors: { items: 'Your cart can hold up to 8 items.' }, codes: { items: 'too_many' } });
    expect(MAX_CART_ITEMS).toBe(8);
  });

  it('a line that is not an object, an unknown, prototype or unavailable sku', () => {
    const c = clone();
    c.products[talent.sku].available = false;
    const r = refused({ ...A, items: [1, { sku: 'nope' }, { sku: 'constructor' }, { sku: talent.sku }, { sku: '' }, { sku: prize.sku }] }, c);
    expect(r.codes).toEqual({ 'items.0': 'bad_items', 'items.1': 'not_available', 'items.2': 'not_available', 'items.3': 'not_available', 'items.4': 'not_available' });
    expect(r.errors['items.1']).toBe('That product is not available.');
  });

  it('the extra licence cannot be put in a cart directly', () => {
    const r = refused({ ...A, items: [{ sku: licence.sku, performances: 3 }] });
    expect(r).toEqual({ errors: { 'items.0': CART_TEXT.notInCart }, codes: { 'items.0': 'not_in_cart' } });
  });

  it('per-package performances: bad values and above the maximum', () => {
    const r = refused({ ...A, items: [{ sku: prize.sku, performances: 7 }, { sku: talent.sku, performances: 'two' }] });
    expect(r.errors).toEqual({ 'items.0.performances': 'Performances cannot be more than 6.', 'items.1.performances': CART_TEXT.performancesWhole });
    expect(r.codes).toEqual({ 'items.0.performances': 'performances', 'items.1.performances': 'performances' });
    for (const p of [0, -1, 1.5]) expect(refused({ ...A, items: [{ sku: prize.sku, performances: p }] }).codes).toEqual({ 'items.0.performances': 'performances' });
  });

  it('a perusal line needs a mapped musical', () => {
    expect(refused({ ...A, items: [{ sku: perusal.sku }] })).toEqual({ errors: { 'items.0.musical': CART_TEXT.chooseMusical }, codes: { 'items.0.musical': 'musical_required' } });
    expect(refused({ ...A, items: [{ sku: perusal.sku, musical: 'not-a-musical' }] }).codes).toEqual({ 'items.0.musical': 'musical_unavailable' });
    expect(refused({ ...A, items: [{ sku: perusal.sku, musical: '../x' }] }).codes).toEqual({ 'items.0.musical': 'musical_unavailable' });
    const c = clone();
    c.products[perusal.sku].perusalScripts = [];
    expect(refused({ ...A, items: [{ sku: perusal.sku, musical: 'the-talent-show' }] }, c).codes).toEqual({ 'items.0': 'not_available' });
  });

  it('no duplicates: the same product twice, the same perusal musical twice, two packages of one musical', () => {
    expect(refused({ ...A, items: [{ sku: prize.sku }, { sku: prize.sku, performances: 4 }] }))
      .toEqual({ errors: { 'items.1': CART_TEXT.duplicate }, codes: { 'items.1': 'duplicate' } });
    expect(refused({ ...A, items: [{ sku: perusal.sku, musical: 'whenigrowup' }, { sku: perusal.sku, musical: 'whenigrowup' }] }).codes)
      .toEqual({ 'items.1': 'duplicate' });
    const c = clone();
    c.products['the-prize-second-package'] = { ...prize, sku: 'the-prize-second-package' };
    const r = refused({ ...A, items: [{ sku: prize.sku }, { sku: 'the-prize-second-package' }] }, c);
    expect(r).toEqual({ errors: { 'items.1': 'Your cart already has a package for The Prize.' }, codes: { 'items.1': 'package_per_musical' } });
  });

  it('a perusal script with the package of the same musical is refused with a clear message', () => {
    const r = refused({ ...A, items: [{ sku: talent.sku }, { sku: perusal.sku, musical: 'the-talent-show' }] });
    expect(r.codes).toEqual({ 'items.1': 'perusal_with_package' });
    expect(r.errors['items.1']).toBe(
      'The perusal script for The Talent Show is not needed because its package is in your cart (the perusal fee is credited against the package). Please remove the perusal script.',
    );
    // Either order.
    expect(refused({ ...A, items: [{ sku: perusal.sku, musical: 'the-talent-show' }, { sku: talent.sku }] }).codes).toEqual({ 'items.0': 'perusal_with_package' });
    // The perusal script of another musical, and the choreography of the same musical, are fine.
    expect(() => buildCheckout({ ...A, items: [{ sku: talent.sku }, { sku: perusal.sku, musical: 'whenigrowup' }, { sku: choreoOf('the-talent-show').sku }] }, base, opts)).not.toThrow();
  });

  it('with several packages each must name its musical', () => {
    const c = clone();
    c.products[prize.sku].musical = null;
    expect(refused({ ...A, items: [{ sku: prize.sku }, { sku: talent.sku }] }, c).codes).toEqual({ 'items.0': 'not_available' });
    expect(() => buildCheckout({ ...A, items: [{ sku: prize.sku }] }, c, opts)).not.toThrow();
  });

  it('answers are checked once for the order, together with the lines', () => {
    const r = refused({ items: [{ sku: 'nope' }] });
    expect(Object.keys(r.errors).sort()).toEqual(['contactName', 'email', 'howHeard', 'items.0', 'school', 'state']);
    expect(r.codes).toEqual({ 'items.0': 'not_available' });
  });

  it('the error is a CheckoutInputError too (so every existing handler refuses it with 400)', () => {
    expect(() => buildCheckout({ ...A, items: [] }, base, opts)).toThrow(CheckoutInputError);
  });
});

describe('the Stripe session for a cart', () => {
  const lines = (r: ReturnType<typeof buildCheckout>) => r.params.line_items as any[];

  it('one line: a cart of one package', () => {
    const r = buildCheckout({ ...A, items: [{ sku: prize.sku, performances: 3 }] }, base, opts);
    expect(r.cart).toBe(true);
    expect(lines(r)).toEqual([
      { quantity: 1, price_data: { currency: 'aud', unit_amount: prize.unitAmount, product_data: { name: prize.name } } },
      { quantity: 1, price_data: { currency: 'aud', unit_amount: licence.unitAmount, product_data: { name: licence.name, description: 'The Prize' } } },
    ]);
    expect(r.amountTotal).toBe(prize.unitAmount + licence.unitAmount);
    expect(r.performances).toBe(3);
    expect(r.items).toEqual([
      { sku: prize.sku, quantity: 1, unitAmount: prize.unitAmount, performances: 3 },
      { sku: licence.sku, quantity: 1, unitAmount: licence.unitAmount, extraFor: prize.sku },
    ]);
    expect(r.params.cancel_url).toBe(`https://example.test${CART_CANCEL_PATH}`);
    expect(r.params.customer_email).toBe('jo@school.example');
    expect(r.params.metadata).toMatchObject({
      sku: prize.sku, performances: '3', includedPerformances: '2', orderId: opts.orderId,
      items: '1', item_1: `${prize.sku}|3|`, school: A.school, contactName: A.contactName, state: 'vic', howHeard: 'google',
    });
    expect(r.params.custom_fields).toBeUndefined();
  });

  it('two lines: performances per package, one extra line per package with extras, each described', () => {
    const r = buildCheckout({ ...A, items: [{ sku: prize.sku, performances: 4 }, { sku: talent.sku, performances: 6 }] }, base, opts);
    expect(lines(r).map((l) => [l.price_data.product_data.name, l.price_data.product_data.description ?? null, l.quantity, l.price_data.unit_amount])).toEqual([
      [prize.name, null, 1, prize.unitAmount],
      [licence.name, 'The Prize', 2, 3500],
      [talent.name, null, 1, talent.unitAmount],
      [licence.name, 'The Talent Show', 4, 3500],
    ]);
    expect(r.amountTotal).toBe(prize.unitAmount + talent.unitAmount + 6 * 3500);
    expect(r.performances).toBe(4);
    expect(r.params.metadata).toMatchObject({ items: '2', item_1: `${prize.sku}|4|`, item_2: `${talent.sku}|6|` });
    // A package at (or below) the included count has no extra line.
    const plain = buildCheckout({ ...A, items: [{ sku: prize.sku, performances: 1 }, { sku: jungleChoreo.sku, performances: 5 }] }, base, opts);
    expect(lines(plain)).toHaveLength(2);
    expect(plain.items).toEqual([
      { sku: prize.sku, quantity: 1, unitAmount: prize.unitAmount, performances: 2 },
      { sku: jungleChoreo.sku, quantity: 1, unitAmount: jungleChoreo.unitAmount },
    ]);
  });

  it('eight lines fit Stripe: lines, metadata keys and values within the limits', () => {
    const eight = [...packages.filter((p) => p.musical !== 'whenigrowup').map((p) => ({ sku: p.sku, performances: 6 })), ...choreos.map((p) => ({ sku: p.sku }))];
    expect(eight).toHaveLength(8);
    const r = buildCheckout({ ...A, state: 'vic', howHeard: 'other', howHeardOther: 'x'.repeat(120), performanceDates: 'd'.repeat(200), performanceVenue: 'v'.repeat(200), items: eight }, base, opts);
    expect(lines(r)).toHaveLength(12);
    const md = r.params.metadata as Record<string, string>;
    expect(Object.keys(md).length).toBeLessThanOrEqual(STRIPE_METADATA.maxKeys);
    for (const [k, v] of Object.entries(md)) {
      expect(k.length).toBeLessThanOrEqual(STRIPE_METADATA.maxKeyLength);
      expect([...v].length).toBeLessThanOrEqual(STRIPE_METADATA.maxValueLength);
    }
    expect(md.items).toBe('8');
    expect(r.amountTotal).toBe(r.items.reduce((s, i) => s + i.unitAmount * i.quantity, 0));
    expect(r.amountTotal).toBe(eight.reduce((s, l) => s + base.products[l.sku].unitAmount, 0) + 4 * 4 * 3500);
    // Dates and venue are asked because the cart has a package.
    expect(md.performanceDates).toBe('d'.repeat(200));
  });

  it('prices, names and currency come from the catalogue only', () => {
    const r = buildCheckout({ ...A, items: [{ sku: prize.sku, price: 1, unitAmount: 1, name: 'Free', currency: 'usd', quantity: 9 }] }, base, opts);
    expect(lines(r)).toEqual([{ quantity: 1, price_data: { currency: 'aud', unit_amount: prize.unitAmount, product_data: { name: prize.name } } }]);
  });

  it('a perusal line is described by its musical; a cart without a package does not keep dates and venue', () => {
    const r = buildCheckout({ ...A, performanceDates: '1 June', items: [{ sku: perusal.sku, musical: 'whenigrowup' }, { sku: jungleChoreo.sku }] }, base, opts);
    expect(lines(r)[0].price_data.product_data).toEqual({ name: perusal.name, description: 'When I Grow Up' });
    expect(r.perusalMusical).toBe('whenigrowup');
    expect(r.performances).toBe(1);
    expect(r.items[0]).toEqual({ sku: perusal.sku, quantity: 1, unitAmount: perusal.unitAmount, musical: 'whenigrowup' });
    expect(r.answers.performanceDates).toBeNull();
    expect((r.params.metadata as any).item_1).toBe(`${perusal.sku}||whenigrowup`);
  });

  it('a form post can send the cart as a JSON string', () => {
    const r = buildCheckout({ ...A, items: JSON.stringify([{ sku: prize.sku, performances: '4' }]) }, base, opts);
    expect(r.performances).toBe(4);
  });
});

describe('cart metadata', () => {
  const resolved = (items: unknown[]) => resolveCart(items, base).lines;

  it('round trip: encode then decode gives the same lines, which resolve to the same items', () => {
    const items = [{ sku: prize.sku, performances: 5 }, { sku: jungleChoreo.sku }, { sku: perusal.sku, musical: 'whenigrowup' }, { sku: talent.sku }];
    const lines = resolved(items);
    const md = encodeCartMetadata(lines);
    expect(md).toEqual({ items: '4', item_1: `${prize.sku}|5|`, item_2: `${jungleChoreo.sku}||`, item_3: `${perusal.sku}||whenigrowup`, item_4: `${talent.sku}|2|` });
    const back = decodeCartMetadata(md)!;
    expect(back).toEqual([{ sku: prize.sku, performances: 5 }, { sku: jungleChoreo.sku }, { sku: perusal.sku, musical: 'whenigrowup' }, { sku: talent.sku, performances: 2 }]);
    expect(cartItems(resolveCart(back, base).lines, base).items).toEqual(cartItems(lines, base).items);
  });

  it('a session without a cart decodes to null; a malformed one is refused, never guessed', () => {
    expect(decodeCartMetadata({ sku: prize.sku })).toBeNull();
    expect(decodeCartMetadata(null)).toBeNull();
    for (const md of [
      { items: '0' }, { items: '9' }, { items: 'x' }, { items: '2', item_1: `${prize.sku}||` },
      { items: '1', item_1: `${prize.sku}|` }, { items: '1', item_1: `${prize.sku}|x|` }, { items: '1', item_1: `${prize.sku}||Bad Slug` },
      { items: '1', item_1: 'bad sku||' }, { items: '1', item_1: `${prize.sku}||`, item_2: `${talent.sku}||` },
    ]) expect(() => decodeCartMetadata(md as any), JSON.stringify(md)).toThrow(CartMetadataError);
  });

  it('the encoder refuses what would not fit', () => {
    expect(() => encodeCartMetadata([])).toThrow();
    const long = { ...prize, sku: 'a'.repeat(600) };
    expect(() => encodeCartMetadata([{ product: long, performances: 2, extra: 0, musical: null, musicalTitle: null }])).toThrow();
    expect(() => encodeCartMetadata([{ product: { ...prize, sku: 'a|b' }, performances: 2, extra: 0, musical: null, musicalTitle: null }])).toThrow();
  });

  it('a rebuild still resolves a product made unavailable after payment, never an unknown one', () => {
    const c = clone();
    c.products[prize.sku].available = false;
    expect(resolveCart([{ sku: prize.sku }], c).codes).toEqual({ 'items.0': 'not_available' });
    expect(resolveCart([{ sku: prize.sku }], c, { rebuild: true }).lines).toHaveLength(1);
    expect(resolveCart([{ sku: 'gone' }], c, { rebuild: true }).lines).toHaveLength(0);
  });
});

describe('reading an order\'s lines', () => {
  const row = (items: unknown[], o: { performances?: number; perusal_musical?: string | null } = {}) =>
    ({ items_json: JSON.stringify(items), performances: o.performances ?? 2, perusal_musical: o.perusal_musical ?? null });

  it('an older single-product order: the first item is the product, a licence after it is its extras', () => {
    const r = orderLines(row([{ sku: prize.sku, quantity: 1, unitAmount: 1 }, { sku: licence.sku, quantity: 3, unitAmount: 1 }], { performances: 5 }), base);
    expect(r.lines.map((l) => [l.sku, l.performances, l.extra, l.musical])).toEqual([[prize.sku, 5, 3, null]]);
    const lic = orderLines(row([{ sku: licence.sku, quantity: 3, unitAmount: 1 }], { performances: 3 }), base);
    expect(lic.lines.map((l) => [l.sku, l.performances])).toEqual([[licence.sku, 3]]);
    const per = orderLines(row([{ sku: perusal.sku, quantity: 1, unitAmount: 1 }], { performances: 1, perusal_musical: 'the-talent-show' }), base);
    expect(per.lines.map((l) => [l.sku, l.performances, l.musical])).toEqual([[perusal.sku, null, 'the-talent-show']]);
  });

  it('a cart order: one line per product with its own count and musical; extras folded into their package', () => {
    const built = buildCheckout({ ...A, items: [{ sku: jungleChoreo.sku }, { sku: prize.sku, performances: 4 }, { sku: talent.sku, performances: 3 }, { sku: perusal.sku, musical: 'whenigrowup' }] }, base, opts);
    const r = orderLines(row(built.items, { performances: built.performances, perusal_musical: 'whenigrowup' }), base);
    expect(r.unknown).toEqual([]);
    expect(r.lines.map((l) => [l.index, l.sku, l.performances, l.extra, l.musical])).toEqual([
      [0, jungleChoreo.sku, null, 0, null], [1, prize.sku, 4, 2, null], [2, talent.sku, 3, 1, null], [3, perusal.sku, null, 0, 'whenigrowup'],
    ]);
  });

  it('a sku no longer in the catalogue is reported, unreadable items give no lines', () => {
    expect(orderLines(row([{ sku: 'gone', quantity: 1, unitAmount: 1 }]), base)).toEqual({ lines: [], unknown: ['gone'] });
    expect(orderLines({ items_json: 'nope', performances: 1, perusal_musical: null }, base).lines).toEqual([]);
  });
});

describe('invoice requests for a cart', () => {
  it('one draft with a line per product plus the extra lines, bank wording as before', () => {
    const b = buildInvoiceRequest({ ...A, items: [{ sku: prize.sku, performances: 4 }, { sku: perusal.sku, musical: 'whenigrowup' }] }, base, { orderId: 'inv1' });
    // An invoice item is { currency, quantity, unit_amount_decimal, description } (Stripe refuses price_data.product_data).
    expect(b.itemParams.map((i) => [i.quantity, i.unit_amount_decimal, i.description])).toEqual([
      [1, String(prize.unitAmount), prize.name],
      [2, '3500', `${licence.name} (The Prize)`],
      [1, String(perusal.unitAmount), `${perusal.name} (When I Grow Up)`],
    ]);
    expect(b.amountTotal).toBe(prize.unitAmount + 7000 + perusal.unitAmount);
    expect(b.productName).toBe(`${prize.name}, ${perusal.name}`);
    expect(b.lines).toEqual([{ name: prize.name, performances: 4, perusalMusical: null }, { name: perusal.name, performances: null, perusalMusical: 'When I Grow Up' }]);
    expect(b.perusalMusical).toBe('whenigrowup');
    expect((b.invoiceParams.metadata as any)).toMatchObject({ source: 'invoice-request', payment: 'bank', items: '2', item_1: `${prize.sku}|4|`, item_2: `${perusal.sku}||whenigrowup` });
    expect((b.invoiceParams.custom_fields as any[]).map((f) => f.name)).not.toContain('Existing licence number');
  });

  it('a tampered cart is refused before any Stripe call', () => {
    expect(() => buildInvoiceRequest({ ...A, items: [{ sku: talent.sku }, { sku: perusal.sku, musical: 'the-talent-show' }] }, base, { orderId: 'inv2' }))
      .toThrow(CheckoutFieldErrors);
    expect(() => buildInvoiceRequest({ ...A, items: [{ sku: licence.sku }] }, base, { orderId: 'inv3' })).toThrow(CheckoutFieldErrors);
  });
});
