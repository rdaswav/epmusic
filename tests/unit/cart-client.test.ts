// A-26: the browser cart (src/lib/cart-client.ts): storage that may be missing, the rules (the same as the Worker's), the
// display amounts and the posted shape. Pure module: runs with a fake store.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CART_KEY, CART_MAX_LINES, addLine, buildCartDisplay, clearCart, clampPerformances, forgetMemory, groupCartErrors, itemsPayload,
  lineAmount, lineProblems, money, orderAmount, parseCart, readCart, removeLine, setPerformances, writeCart,
  type CartDisplay, type StoreLike,
} from '../../src/lib/cart-client';
import { cartPageText, CART_PAGE_TEXT } from '../../src/lib/cart-text';

const display: CartDisplay = {
  products: {
    'prize-pkg': { name: 'The Prize - Musical Package', price: 250, kind: 'package', musical: 'the-prize', musicalTitle: 'The Prize' },
    'jungle-pkg': { name: "It's A Jungle Out There - Musical Package", price: 250, kind: 'package', musical: 'itsajungleoutthere', musicalTitle: "It's A Jungle Out There" },
    'prize-choreo': { name: 'The Prize - Choreography Videos', price: 100, kind: 'choreography', musical: 'the-prize', musicalTitle: 'The Prize' },
    perusal: { name: 'Perusal Scripts', price: 50, kind: 'perusal', musical: null, musicalTitle: null, musicals: { 'the-prize': 'The Prize', whenigrowup: 'When I Grow Up' } },
    licence: { name: 'Additional Performing Rights Licence', price: 35, kind: 'licence', musical: null, musicalTitle: null },
  },
  extraPrice: 35, included: 2, max: 6, performanceCount: true,
};

function fakeStore(): StoreLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: (k) => { data.delete(k); } };
}
const throwing: StoreLike = {
  getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => { throw new Error('blocked'); },
};

beforeEach(() => forgetMemory());

describe('storage', () => {
  it('saves and reads the lines, and nothing else', () => {
    const s = fakeStore();
    expect(readCart(s)).toEqual([]);
    expect(writeCart([{ sku: 'prize-pkg', performances: 3 }, { sku: 'perusal', musical: 'the-prize' }], s)).toBe(true);
    expect(readCart(s)).toEqual([{ sku: 'prize-pkg', performances: 3 }, { sku: 'perusal', musical: 'the-prize' }]);
    expect(JSON.parse(s.data.get(CART_KEY)!)).toEqual({ items: [{ sku: 'prize-pkg', performances: 3 }, { sku: 'perusal', musical: 'the-prize' }] });
    clearCart(s);
    expect(readCart(s)).toEqual([]);
  });

  it('never keeps a price, a name or any other key from what was stored', () => {
    const raw = JSON.stringify({ items: [{ sku: 'prize-pkg', price: 1, name: 'x', unitAmount: 5, performances: 4, extra: 'y' }] });
    expect(parseCart(raw)).toEqual([{ sku: 'prize-pkg', performances: 4 }]);
  });

  it('reads garbage as an empty cart and drops lines that are not usable', () => {
    for (const raw of [null, '', 'not json', '42', '{"items":"x"}', '{"items":[1,null,"a"]}']) expect(parseCart(raw)).toEqual([]);
    expect(parseCart(JSON.stringify([{ sku: 'a b' }, { sku: '../x' }, { sku: 'ok', performances: -1, musical: 'Bad Slug' }]))).toEqual([{ sku: 'ok' }]);
    expect(parseCart(JSON.stringify({ items: Array.from({ length: 20 }, (_, i) => ({ sku: `p${i}` })) }))).toHaveLength(CART_MAX_LINES);
  });

  it('works when storage is blocked: the cart lives in memory and nothing throws', () => {
    expect(readCart(throwing)).toEqual([]);
    expect(writeCart([{ sku: 'prize-pkg' }], throwing)).toBe(false);
    expect(readCart(throwing)).toEqual([{ sku: 'prize-pkg' }]);
    expect(() => clearCart(throwing)).not.toThrow();
    expect(readCart(throwing)).toEqual([]);
  });

  it('works when there is no storage at all', () => {
    expect(readCart(null)).toEqual([]);
    expect(writeCart([{ sku: 'prize-pkg' }], null)).toBe(false);
    expect(readCart(null)).toEqual([{ sku: 'prize-pkg' }]);
  });
});

describe('adding and removing', () => {
  it('adds a package with its performances inside the limits, and a perusal script with its musical', () => {
    let r = addLine([], { sku: 'prize-pkg', performances: 4 }, display);
    expect(r.lines).toEqual([{ sku: 'prize-pkg', performances: 4 }]);
    r = addLine(r.lines, { sku: 'perusal', musical: 'whenigrowup' }, display);
    expect(r.lines).toEqual([{ sku: 'prize-pkg', performances: 4 }, { sku: 'perusal', musical: 'whenigrowup' }]);
    expect(addLine([], { sku: 'prize-pkg', performances: 99 }, display).lines[0].performances).toBe(6);
    expect(addLine([], { sku: 'prize-pkg', performances: 1 }, display).lines[0].performances).toBe(1);
    expect(addLine([], { sku: 'prize-pkg' }, display).lines[0].performances).toBe(2);
    // Other kinds ignore a stray count or musical.
    expect(addLine([], { sku: 'prize-choreo', performances: 5, musical: 'x' }, display).lines).toEqual([{ sku: 'prize-choreo' }]);
  });

  it('refuses a repeat (no quantities), but the perusal scripts of two musicals are two products', () => {
    const a = addLine([], { sku: 'prize-choreo' }, display).lines;
    expect(addLine(a, { sku: 'prize-choreo' }, display)).toEqual({ lines: a, failure: 'duplicate' });
    const p = addLine([], { sku: 'perusal', musical: 'the-prize' }, display).lines;
    expect(addLine(p, { sku: 'perusal', musical: 'the-prize' }, display).failure).toBe('duplicate');
    expect(addLine(p, { sku: 'perusal', musical: 'whenigrowup' }, display).lines).toHaveLength(2);
  });

  it('refuses unknown products, the extra licence, an unmapped musical and a full cart', () => {
    expect(addLine([], { sku: 'nope' }, display).failure).toBe('unknown');
    expect(addLine([], { sku: 'licence' }, display).failure).toBe('unknown');
    expect(addLine([], { sku: 'perusal' }, display).failure).toBe('musical');
    expect(addLine([], { sku: 'perusal', musical: 'the-christmas-story' }, display).failure).toBe('musical');
    const full = Array.from({ length: CART_MAX_LINES }, (_, i) => ({ sku: `x${i}` }));
    const big: CartDisplay = { ...display, products: { ...display.products, ...Object.fromEntries(full.map((l) => [l.sku, { name: l.sku, price: 1, kind: 'choreography', musical: null, musicalTitle: null }])) } };
    expect(addLine(full, { sku: 'prize-choreo' }, big).failure).toBe('too_many');
  });

  it('ignores performances when Site settings turn the count off', () => {
    expect(addLine([], { sku: 'prize-pkg', performances: 4 }, { ...display, performanceCount: false }).lines).toEqual([{ sku: 'prize-pkg' }]);
  });

  it('removes one line and sets a package count inside the limits', () => {
    const lines = [{ sku: 'prize-pkg', performances: 2 }, { sku: 'prize-choreo' }];
    expect(removeLine(lines, 0)).toEqual([{ sku: 'prize-choreo' }]);
    expect(removeLine(lines, 5)).toEqual(lines);
    expect(setPerformances(lines, 0, 5, display)[0].performances).toBe(5);
    expect(setPerformances(lines, 0, 50, display)[0].performances).toBe(6);
    expect(setPerformances(lines, 1, 5, display)[1]).toEqual({ sku: 'prize-choreo' });
    expect(clampPerformances(undefined, display)).toBe(2);
    // #57: 1 performance is offered, included in the package like 2, so it costs no more than 2.
    expect(clampPerformances(1, display)).toBe(1);
    expect(clampPerformances(0, display)).toBe(1);
    expect(lineAmount({ sku: 'prize-pkg', performances: 1 }, display)).toBe(lineAmount({ sku: 'prize-pkg', performances: 2 }, display));
  });
});

describe('problems the Worker would refuse', () => {
  it('finds a repeat, a second package for one musical, an unknown product and the extra licence', () => {
    expect(lineProblems([{ sku: 'prize-choreo' }, { sku: 'prize-choreo' }], display)[1].code).toBe('duplicate');
    expect(lineProblems([{ sku: 'nope' }], display)[0].code).toBe('unknown');
    expect(lineProblems([{ sku: 'licence' }], display)[0].code).toBe('unknown');
    const two: CartDisplay = { ...display, products: { ...display.products, 'prize-pkg-2': { ...display.products['prize-pkg'], name: 'Again' } } };
    expect(lineProblems([{ sku: 'prize-pkg' }, { sku: 'prize-pkg-2' }], two)[1]).toEqual({ code: 'package_per_musical', musicalTitle: 'The Prize' });
    expect(lineProblems([{ sku: 'prize-pkg' }, { sku: 'jungle-pkg' }, { sku: 'prize-choreo' }], display)).toEqual({});
  });

  it('finds a perusal script together with its musical\'s package, in either order', () => {
    expect(lineProblems([{ sku: 'prize-pkg' }, { sku: 'perusal', musical: 'the-prize' }], display)[1]).toEqual({ code: 'perusal_with_package', musicalTitle: 'The Prize' });
    expect(lineProblems([{ sku: 'perusal', musical: 'the-prize' }, { sku: 'prize-pkg' }], display)[0].code).toBe('perusal_with_package');
    expect(lineProblems([{ sku: 'perusal', musical: 'whenigrowup' }, { sku: 'prize-pkg' }], display)).toEqual({});
  });
});

describe('amounts (shown only)', () => {
  it('prices a package with its extra performances and totals the order from the catalogue data', () => {
    expect(lineAmount({ sku: 'prize-pkg', performances: 2 }, display)).toBe(250);
    expect(lineAmount({ sku: 'prize-pkg', performances: 5 }, display)).toBe(250 + 3 * 35);
    expect(lineAmount({ sku: 'prize-choreo' }, display)).toBe(100);
    expect(orderAmount([{ sku: 'prize-pkg', performances: 4 }, { sku: 'prize-choreo' }, { sku: 'perusal', musical: 'whenigrowup' }], display)).toBe(250 + 70 + 100 + 50);
    expect(orderAmount([], display)).toBe(0);
    expect(money(420)).toBe('$420 AUD');
    expect(money(25.5)).toBe('$25.50 AUD');
    expect(money(null)).toBe('');
  });

  it('gives no amount when a price is not a number or the extra price is missing', () => {
    const odd: CartDisplay = { ...display, products: { ...display.products, 'prize-choreo': { ...display.products['prize-choreo'], price: null } }, extraPrice: null };
    expect(lineAmount({ sku: 'prize-choreo' }, odd)).toBeNull();
    expect(orderAmount([{ sku: 'prize-pkg' }, { sku: 'prize-choreo' }], odd)).toBeNull();
    expect(lineAmount({ sku: 'prize-pkg', performances: 4 }, odd)).toBeNull();
    expect(lineAmount({ sku: 'gone' }, display)).toBeNull();
  });
});

describe('what is posted', () => {
  it('is the Worker\'s items shape: sku, a package\'s performances, a perusal script\'s musical; no price and no name', () => {
    const lines = [{ sku: 'prize-pkg', performances: 4 }, { sku: 'prize-choreo', performances: 3 }, { sku: 'perusal', musical: 'the-prize' }];
    expect(itemsPayload(lines, display)).toEqual([{ sku: 'prize-pkg', performances: 4 }, { sku: 'prize-choreo' }, { sku: 'perusal', musical: 'the-prize' }]);
    expect(JSON.stringify(itemsPayload(lines, display))).not.toMatch(/price|name|amount/i);
    expect(itemsPayload([{ sku: 'prize-pkg', performances: 4 }], { ...display, performanceCount: false })).toEqual([{ sku: 'prize-pkg' }]);
  });

  it('sorts the API\'s cart errors into the whole cart, each line and the questions', () => {
    expect(groupCartErrors({
      items: 'Your cart is empty.', 'items.0': 'That product is not available.', 'items.0.performances': 'Performances cannot be more than 6.',
      'items.2.musical': 'Please choose a musical.', school: 'Please enter the school or organisation name.',
    })).toEqual({
      whole: 'Your cart is empty.',
      lines: { 0: ['That product is not available.', 'Performances cannot be more than 6.'], 2: ['Please choose a musical.'] },
      rest: { school: 'Please enter the school or organisation name.' },
    });
    expect(groupCartErrors(null)).toEqual({ whole: '', lines: {}, rest: {} });
  });
});

describe('display data from the product documents', () => {
  it('reads prices, musicals and the perusal mapping from the content shapes, and the limits from settings', () => {
    const d = buildCartDisplay([
      { _sys: { filename: 'a' }, name: 'A', price: 250, kind: 'package', musical: { title: 'The Prize', _sys: { filename: 'the-prize' } } },
      { _sys: { filename: 'p' }, name: 'P', price: '50', kind: 'perusal', perusalScripts: [
        { musical: { title: 'The Prize', _sys: { filename: 'the-prize' } }, file: 'x.pdf' },
        { musical: { title: 'No file', _sys: { filename: 'nofile' } }, file: ' ' },
      ] },
    ], { price: 35 }, { licence: { performanceCount: true, includedPerformances: 2, maxPerformances: 6 } });
    expect(d.products.a).toMatchObject({ price: 250, musical: 'the-prize', musicalTitle: 'The Prize' });
    expect(d.products.p).toMatchObject({ price: null, musicals: { 'the-prize': 'The Prize' } });
    expect(d).toMatchObject({ extraPrice: 35, included: 2, max: 6, performanceCount: true });
  });
});

describe('cart wording', () => {
  it('uses the built-in words, with the editor\'s overrides for any box filled in', () => {
    expect(cartPageText(null)).toEqual(CART_PAGE_TEXT);
    expect(cartPageText({ addToCartLabel: ' Put in cart ', removeLabel: '', totalLabel: null }).addToCartLabel).toBe('Put in cart');
    expect(cartPageText({ removeLabel: '' }).removeLabel).toBe(CART_PAGE_TEXT.removeLabel);
  });
});
