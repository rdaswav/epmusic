import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import {
  assertKeyAllowed, buildCheckout, CHECKOUT_TEXT, CheckoutInputError, parseCheckoutInput,
} from '../../src/lib/checkout';
import type { Catalogue } from '../../src/lib/catalogue';

const base = buildCatalogue(resolve(__dirname, '../..')) as Catalogue;
const opts = { siteUrl: 'https://example.test/', orderId: '11111111-1111-4111-8111-111111111111' };
const all = Object.values(base.products);
const packages = all.filter((p) => p.kind === 'package');
const licence = all.find((p) => p.kind === 'licence')!;

const withSettings = (licenceOver: object = {}, business: object = {}): Catalogue =>
  structuredClone({ ...base, licence: { ...base.licence, ...licenceOver }, business: { ...base.business, ...business } });

/** The answers every form post carries (C-17). */
const A = { school: 'Test Primary School', contactName: 'Jo Citizen', email: 'Jo@School.example', state: 'vic', howHeard: 'google' };

const lines = (r: ReturnType<typeof buildCheckout>) => r.params.line_items as any[];

describe('buildCheckout', () => {
  it('reads the included count from settings', () => {
    expect(base.licence.includedPerformances).toBe(2);
  });

  it.each(packages.map((p) => [p.sku, p.unitAmount]))('package %s uses the catalogue amount', (sku, amount) => {
    const r = buildCheckout({ ...A, sku }, base, opts);
    expect(lines(r)).toHaveLength(1);
    expect(lines(r)[0].price_data.unit_amount).toBe(amount);
    expect(lines(r)[0].price_data.currency).toBe('aud');
    expect(lines(r)[0].price_data.product_data.name).toBe(base.products[sku as string].name);
    expect(r.performances).toBe(2);
    expect(r.amountTotal).toBe(amount);
  });

  it('adds extra performances as the licence sku at 3500', () => {
    const r = buildCheckout({ ...A, sku: packages[0].sku, performances: 4 }, base, opts);
    expect(lines(r)).toHaveLength(2);
    expect(lines(r)[1].quantity).toBe(2);
    expect(lines(r)[1].price_data.unit_amount).toBe(3500);
    expect(r.performances).toBe(4);
    expect(r.amountTotal).toBe(packages[0].unitAmount + 7000);
    expect(r.params.metadata).toMatchObject({ sku: packages[0].sku, performances: '4', includedPerformances: '2', orderId: opts.orderId });
  });

  it('rejects performances above the max, and accepts exactly the max', () => {
    expect(() => buildCheckout({ ...A, sku: packages[0].sku, performances: 7 }, base, opts)).toThrow(CheckoutInputError);
    expect(() => buildCheckout({ ...A, sku: licence.sku, performances: 7 }, base, opts)).toThrow(CheckoutInputError);
    expect(buildCheckout({ ...A, sku: packages[0].sku, performances: 6 }, base, opts).performances).toBe(6);
  });

  it('rejects bad performance values', () => {
    for (const performances of [0, -1, 1.5, 'abc']) {
      expect(() => parseCheckoutInput({ sku: 'x', performances })).toThrow(CheckoutInputError);
    }
  });

  it('ignores tampered price, amount, name and currency in the input', () => {
    const r = buildCheckout(
      { ...A, sku: packages[0].sku, price: 1, amount: 1, unit_amount: 1, name: 'Free', currency: 'usd', unitAmount: 1 },
      base, opts,
    );
    expect(lines(r)[0].price_data.unit_amount).toBe(packages[0].unitAmount);
    expect(lines(r)[0].price_data.currency).toBe('aud');
    expect(lines(r)[0].price_data.product_data.name).toBe(packages[0].name);
  });

  it('rejects unknown, prototype and unavailable skus', () => {
    expect(() => buildCheckout({ ...A, sku: 'nope' }, base, opts)).toThrow(CheckoutInputError);
    expect(() => buildCheckout({ ...A, sku: 'constructor' }, base, opts)).toThrow(CheckoutInputError);
    expect(() => buildCheckout({}, base, opts)).toThrow(CheckoutInputError);
    const c = withSettings();
    c.products[packages[0].sku].available = false;
    expect(() => buildCheckout({ ...A, sku: packages[0].sku }, c, opts)).toThrow(CheckoutInputError);
  });

  it('licence sku alone: quantity is performances, number goes to metadata', () => {
    const r = buildCheckout({ ...A, sku: licence.sku, performances: 3, licenceNumber: 'ep-2026-0007' }, base, opts);
    expect(lines(r)).toHaveLength(1);
    expect(lines(r)[0].quantity).toBe(3);
    expect(r.params.metadata).toMatchObject({ licenceNumber: 'EP-2026-0007' });
    // C-17: school, performances, dates and venue are asked on our page; no existing number was needed here.
    expect(r.params.custom_fields).toBeUndefined();
  });

  it('licence number is optional and validated', () => {
    const r = buildCheckout({ ...A, sku: licence.sku }, base, opts);
    expect(lines(r)[0].quantity).toBe(1);
    expect((r.params.metadata as any).licenceNumber).toBeUndefined();
    expect((r.params.custom_fields as any[]).map((f) => f.key)).toEqual(['licencenumber']);
    expect(() => buildCheckout({ ...A, sku: licence.sku, licenceNumber: 'EP-26-1' }, base, opts)).toThrow(CheckoutInputError);
  });

  it('ignores licenceNumber and performances on other kinds', () => {
    const other = all.find((p) => p.kind === 'choreography')!;
    const r = buildCheckout({ ...A, sku: other.sku, performances: 5, licenceNumber: 'EP-2026-0001' }, base, opts);
    expect(lines(r)).toHaveLength(1);
    expect(lines(r)[0].quantity).toBe(1);
    expect((r.params.metadata as any).licenceNumber).toBeUndefined();
  });

  it('never has more than 3 custom fields, never asks for school, dates or venue, in every settings combination', () => {
    for (const datesAndVenue of [true, false]) {
      for (const extraLicenceByNumber of [true, false]) {
        for (const performanceCount of [true, false]) {
          for (const p of all) {
            for (const licenceNumber of [undefined, 'EP-2026-0001']) {
              const c = withSettings({ datesAndVenue, extraLicenceByNumber, performanceCount });
              const musical = p.kind === 'perusal' ? p.perusalScripts![0].musical : undefined;
              const r = buildCheckout({ ...A, sku: p.sku, licenceNumber, musical }, c, opts);
              const f = (r.params.custom_fields ?? []) as any[];
              expect(f.length).toBeLessThanOrEqual(3);
              expect(f.map((x) => x.key).filter((k) => k !== 'licencenumber')).toEqual([]);
            }
          }
        }
      }
    }
  });

  it('ignores performances when performanceCount is off', () => {
    const r = buildCheckout({ ...A, sku: packages[0].sku, performances: 5 }, withSettings({ performanceCount: false }), opts);
    expect(lines(r)).toHaveLength(1);
    expect(r.performances).toBe(2);
  });

  it('switches invoice wording with the GST flag', () => {
    const no = buildCheckout({ ...A, sku: packages[0].sku }, withSettings({}, { gstRegistered: false, abn: '' }), opts);
    const inv = (no.params.invoice_creation as any);
    expect(inv.enabled).toBe(true);
    expect(inv.invoice_data.footer).toBe('No GST has been charged.');
    expect(inv.invoice_data.description).toBeUndefined();
    expect(inv.invoice_data.custom_fields).toBeUndefined();

    const abn = buildCheckout({ ...A, sku: packages[0].sku }, withSettings({}, { gstRegistered: false, abn: '12 345 678 901' }), opts);
    expect((abn.params.invoice_creation as any).invoice_data.custom_fields).toEqual([{ name: CHECKOUT_TEXT.abnLabel, value: '12 345 678 901' }]);

    const yes = buildCheckout({ ...A, sku: packages[0].sku }, withSettings({}, { gstRegistered: true }), opts);
    const d = (yes.params.invoice_creation as any).invoice_data;
    expect(d.description).toBe('Tax Invoice');
    expect(d.footer).toBeUndefined();
  });

  it('sets URLs, promotion codes and mode', () => {
    const r = buildCheckout({ ...A, sku: packages[0].sku }, base, opts);
    expect(r.params.mode).toBe('payment');
    expect(r.params.allow_promotion_codes).toBe(true);
    expect(r.params.success_url).toBe('https://example.test/thank-you?session_id={CHECKOUT_SESSION_ID}');
    expect(r.params.cancel_url).toBe(`https://example.test/product-page/${packages[0].sku}`);
  });
});

describe('assertKeyAllowed', () => {
  it('accepts test keys', () => {
    expect(assertKeyAllowed('sk_test_abc', undefined)).toBe('sk_test_abc');
  });
  it('refuses live keys unless explicitly allowed', () => {
    expect(() => assertKeyAllowed('sk_live_abc', undefined)).toThrow();
    expect(() => assertKeyAllowed('sk_live_abc', 'false')).toThrow();
    expect(assertKeyAllowed('sk_live_abc', 'true')).toBe('sk_live_abc');
  });
  it('refuses a missing key', () => {
    expect(() => assertKeyAllowed(undefined, 'true')).toThrow();
  });
});
