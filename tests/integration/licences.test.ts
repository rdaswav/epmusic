// Perusal credit redemption and extra (amended) licences, end to end.
import { describe, expect, it } from 'vitest';
import {
  buy, licenceFor, licenceNumberIn, mockStripe, skuOf, sql, stack, uniq,
} from './support/helpers';

const isMock = () => stack().target === 'mock';

describe('perusal credit redeemed on a later package purchase', () => {
  it('marks the code redeemed once, and the owner email shows it', async () => {
    if (!isMock()) return;
    const perusal = skuOf('perusal');
    const pkg = skuOf('package');
    const earned = await buy({ sku: perusal.sku, musical: perusal.perusalScripts![0].musical });
    const promo = (await mockStripe()).promotionCodes.find((p: any) => p.metadata?.orderId === earned.order.id);
    expect(promo?.code).toMatch(/^PERUSAL-/);
    expect(sql('SELECT redeemed_order_id FROM promo_credits WHERE code = ?', promo.code)[0].redeemed_order_id).toBeNull();

    // The buyer uses the code at checkout: Stripe reports the promotion code id and the $50 discount.
    const used = await buy({ sku: pkg.sku }, { promotionCodeId: promo.id, discountCents: perusal.unitAmount });
    expect(used.webhook.status).toBe(200);
    expect(used.order).toMatchObject({ status: 'fulfilled', amount_total: pkg.unitAmount - perusal.unitAmount });
    const row = sql('SELECT * FROM promo_credits WHERE code = ?', promo.code)[0];
    expect(row).toMatchObject({ redeemed_order_id: used.order.id, earned_order_id: earned.order.id });
    expect(row.redeemed_at).toBeTruthy();
    expect(used.ownerEmail!.text).toContain(`Perusal credit code redeemed: ${promo.code} ($50.00 off)`);
    expect(used.ownerEmail!.text).toContain('Promotion code discount');

    // The code is one-use: a second order reporting it is not recorded as a redemption.
    const reuse = await buy({ sku: pkg.sku }, { promotionCodeId: promo.id, discountCents: perusal.unitAmount });
    expect(reuse.webhook.status).toBe(200);
    expect(sql('SELECT redeemed_order_id FROM promo_credits WHERE code = ?', promo.code)[0].redeemed_order_id).toBe(used.order.id);
    expect(reuse.ownerEmail!.text).not.toContain('Perusal credit code redeemed');

    // Replaying the redeeming event changes nothing.
    const { postWebhook } = await import('./support/helpers');
    expect((await postWebhook(used.event)).status).toBe(200);
    expect(sql('SELECT redeemed_order_id FROM promo_credits WHERE code = ?', promo.code)[0].redeemed_order_id).toBe(used.order.id);
  });

  it('a promotion code that is not ours is ignored', async () => {
    if (!isMock()) return;
    const pkg = skuOf('package');
    // A code made in the Dashboard: create it directly on the mock so Stripe "knows" it.
    const c = await fetch(`${stack().mockOrigin}/v1/coupons`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ id: 'dash-10', amount_off: '1000', currency: 'aud' }) });
    expect(c.ok).toBe(true);
    const p = await (await fetch(`${stack().mockOrigin}/v1/promotion_codes`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ 'promotion[type]': 'coupon', 'promotion[coupon]': 'dash-10', code: uniq('DASH') }) })).json();
    const b = await buy({ sku: pkg.sku }, { promotionCodeId: p.id, discountCents: 1000 });
    expect(b.webhook.status).toBe(200);
    expect(b.order.status).toBe('fulfilled');
    expect(b.ownerEmail!.text).not.toContain('Perusal credit code redeemed');
  });
});

describe('extra licence', () => {
  async function originalLicence(school: string) {
    const pkg = skuOf('package');
    const first = await buy({ sku: pkg.sku }, { school });
    const lic = licenceFor(first.order.id)[0];
    expect(lic.licence_number).toMatch(/^EP-\d{4}-\d{4}$/);
    return lic;
  }
  const extra = (licenceNumber: string, school: string, extraPaid: Record<string, unknown> = {}) =>
    buy({ sku: skuOf('licence').sku, licenceNumber }, { school, ...extraPaid });

  it('amends the quoted licence when the school matches (case, spacing and punctuation ignored)', async () => {
    const school = `St. Mary's  P.S. ${uniq('')}`;
    const original = await originalLicence(school);
    const b = await extra(original.licence_number, school.toLowerCase().replace(/[.']/g, ''));
    expect(b.webhook.status).toBe(200);
    expect(b.order).toMatchObject({ status: 'fulfilled', existing_licence_number: original.licence_number });
    const lic = licenceFor(b.order.id)[0];
    expect(lic).toMatchObject({ amends_licence_number: original.licence_number, musical_slug: original.musical_slug, performances: 1 });
    expect(lic.licence_number).not.toBe(original.licence_number);
    expect(b.ownerEmail!.text).not.toContain('LICENCE CHECK');
    expect(licenceNumberIn(b.buyerEmail!.text)).toBe(lic.licence_number);
    expect(b.buyerEmail!.attachments).toHaveLength(2);
  });

  it('issues a standalone licence and warns the owner when the school does not match', async () => {
    const original = await originalLicence(`Riverside Primary ${uniq('')}`);
    const b = await extra(original.licence_number, 'A Completely Different School');
    expect(b.webhook.status).toBe(200);
    const lic = licenceFor(b.order.id)[0];
    expect(lic.amends_licence_number).toBeNull();
    expect(lic.licence_number).not.toBe(original.licence_number);
    expect(b.order.status).toBe('fulfilled');
    expect(b.ownerEmail!.text).toContain('LICENCE CHECK');
    expect(b.ownerEmail!.text).toContain(original.licence_number);
    expect(b.ownerEmail!.text).toContain('A standalone licence was issued');
    // The original licence is untouched.
    expect(sql('SELECT school_name FROM licences WHERE licence_number = ?', original.licence_number)[0].school_name).toContain('Riverside');
  });

  it('a number typed into the checkout field (not the request) is used the same way', async () => {
    const school = `Typed Number School ${uniq('')}`;
    const original = await originalLicence(school);
    const b = await buy({ sku: skuOf('licence').sku }, { school, licenceNumberField: original.licence_number.toLowerCase() });
    expect(licenceFor(b.order.id)[0].amends_licence_number).toBe(original.licence_number);
  });

  it('an unknown (older) licence number is kept on the order and issues a standalone licence', async () => {
    const b = await extra('EP-2019-0042', uniq('Old School '));
    expect(b.webhook.status).toBe(200);
    expect(b.order).toMatchObject({ status: 'fulfilled', existing_licence_number: 'EP-2019-0042' });
    expect(licenceFor(b.order.id)[0].amends_licence_number).toBeNull();
  });
});
