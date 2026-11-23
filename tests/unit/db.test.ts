import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import type { D1Database } from '../../src/lib/db';
import {
  claimEvent, completeEvent, createPendingOrder, createPromoCredit, getOrderById, getOrderBySession, insertLicence,
  markEventProcessed, markOrderFailed, markOrderPaid, markOrderRefunded, nextLicenceNumber, redeemPromoCredit,
  releaseEvent, setOrderInvoiceId, updateOrderDetails,
} from '../../src/lib/db';
import { resetDb } from './helpers/d1';

let db: D1Database;
let dispose: () => Promise<void>;

beforeAll(async () => {
  const proxy = await getPlatformProxy<{ DB: any }>({ persist: false });
  db = proxy.env.DB;
  dispose = proxy.dispose;
}, 60000);

afterAll(async () => {
  await dispose?.();
});

beforeEach(async () => {
  await resetDb(db);
});

const order = (sessionId = 'cs_test_1') =>
  createPendingOrder(db, {
    stripeSessionId: sessionId,
    customerEmail: 'a@example.com',
    schoolName: 'Test PS',
    performances: 2,
    items: [{ sku: 'the-prize-complete-musical-package', quantity: 1, unitAmount: 25000 }],
    amountTotal: 25000,
  });

describe('orders', () => {
  it('inserts a pending order and marks it paid once', async () => {
    const id = await order();
    let row = await getOrderBySession(db, 'cs_test_1');
    expect(row?.id).toBe(id);
    expect(row?.status).toBe('pending');
    expect(row?.currency).toBe('aud');
    expect(JSON.parse(row!.items_json)[0].unitAmount).toBe(25000);

    expect(await markOrderPaid(db, 'cs_test_1', { paymentIntentId: 'pi_1' })).toBe(true);
    row = await getOrderBySession(db, 'cs_test_1');
    expect(row?.status).toBe('paid');
    expect(row?.stripe_payment_intent_id).toBe('pi_1');
    expect(await markOrderPaid(db, 'cs_test_1')).toBe(false);
    expect(await markOrderPaid(db, 'cs_missing')).toBe(false);
  });

  it('rejects duplicate sessions and invalid status', async () => {
    await order();
    await expect(order()).rejects.toThrow();
    await expect(db.prepare("UPDATE orders SET status = 'bogus'").run()).rejects.toThrow();
  });
});

describe('processed_events', () => {
  it('is idempotent', async () => {
    expect(await markEventProcessed(db, 'evt_1', 'checkout.session.completed')).toBe(true);
    expect(await markEventProcessed(db, 'evt_1', 'checkout.session.completed')).toBe(false);
    expect(await markEventProcessed(db, 'evt_2', 'invoice.paid')).toBe(true);
  });

  it('claimEvent: one claim, done is final, release makes it retryable', async () => {
    const c = await claimEvent(db, 'evt_1', 'checkout.session.completed');
    expect(c.status).toBe('claimed');
    expect(await claimEvent(db, 'evt_1', 'checkout.session.completed')).toEqual({ status: 'in_progress' });
    // A stale token never removes the live claim.
    expect(await releaseEvent(db, 'evt_1', '2000-01-01T00:00:00.000Z')).toBe(false);
    expect(await releaseEvent(db, 'evt_1', (c as { token: string }).token)).toBe(true);
    const again = await claimEvent(db, 'evt_1', 'checkout.session.completed');
    expect(again.status).toBe('claimed');
    await completeEvent(db, 'evt_1');
    expect(await claimEvent(db, 'evt_1', 'checkout.session.completed')).toEqual({ status: 'done' });
    // Done events can never be released or taken over.
    expect(await releaseEvent(db, 'evt_1', (again as { token: string }).token)).toBe(false);
    expect(await claimEvent(db, 'evt_1', 'x', { nowMs: Date.now() + 86_400_000 })).toEqual({ status: 'done' });
    // markEventProcessed rows count as done.
    await markEventProcessed(db, 'evt_3', 'invoice.paid');
    expect(await claimEvent(db, 'evt_3', 'invoice.paid')).toEqual({ status: 'done' });
  });

  it('claimEvent: an abandoned claim is taken over after the lease, by one delivery only', async () => {
    const t0 = Date.parse('2026-11-23T00:00:00.000Z');
    expect((await claimEvent(db, 'evt_1', 't', { nowMs: t0 })).status).toBe('claimed');
    expect((await claimEvent(db, 'evt_1', 't', { nowMs: t0 + 60_000 })).status).toBe('in_progress');
    const later = t0 + 121_000;
    const both = await Promise.all([claimEvent(db, 'evt_1', 't', { nowMs: later }), claimEvent(db, 'evt_1', 't', { nowMs: later + 1 })]);
    expect(both.filter((c) => c.status === 'claimed')).toHaveLength(1);
  });

  it('concurrent first claims: exactly one wins', async () => {
    const all = await Promise.all(Array.from({ length: 5 }, () => claimEvent(db, 'evt_c', 't')));
    expect(all.filter((c) => c.status === 'claimed')).toHaveLength(1);
  });
});

describe('order status helpers', () => {
  it('failed, refunded and invoice id never regress or overwrite', async () => {
    const id = await order();
    expect(await updateOrderDetails(db, id, { customerEmail: 'b@example.com', schoolName: 'X', performances: 3,
      paymentIntentId: 'pi_9', invoiceId: 'in_1', amountTotal: 100, currency: 'AUD' })).toBe(true);
    let row = await getOrderById(db, id);
    expect(row).toMatchObject({ customer_email: 'b@example.com', school_name: 'X', performances: 3,
      stripe_payment_intent_id: 'pi_9', stripe_invoice_id: 'in_1', amount_total: 100, currency: 'aud' });
    // Empty or missing values leave fields as they are; an invoice id is never replaced.
    await updateOrderDetails(db, id, { customerEmail: '', schoolName: null, performances: 0, invoiceId: 'in_2' });
    row = await getOrderById(db, id);
    expect(row).toMatchObject({ customer_email: 'b@example.com', school_name: 'X', performances: 3, stripe_invoice_id: 'in_1' });
    expect(await setOrderInvoiceId(db, id, 'in_2')).toBe(false);
    expect(await setOrderInvoiceId(db, id, 'in_1')).toBe(true);

    expect(await markOrderRefunded(db, 'pi_9')).toBe(false); // pending: nothing to refund
    expect(await markOrderFailed(db, id)).toBe(true);
    expect(await markOrderPaid(db, 'cs_test_1')).toBe(true);
    expect(await markOrderFailed(db, id)).toBe(false);
    expect(await markOrderRefunded(db, 'pi_9')).toBe(true);
    expect(await markOrderPaid(db, 'cs_test_1')).toBe(false);
    expect(await updateOrderDetails(db, id, { schoolName: 'Y' })).toBe(false);
    expect((await getOrderById(db, id))?.status).toBe('refunded');
  });
});

describe('licences', () => {
  it('numbers increment per year', async () => {
    expect(await nextLicenceNumber(db, 2026)).toBe('EP-2026-0001');
    expect(await nextLicenceNumber(db, 2026)).toBe('EP-2026-0002');
    expect(await nextLicenceNumber(db, 2027)).toBe('EP-2027-0001');
    expect(await nextLicenceNumber(db, 2026)).toBe('EP-2026-0003');
  });

  it('are unique and can amend another licence', async () => {
    const id = await order();
    const base = {
      orderId: id, musicalSlug: 'the-prize', schoolName: 'Test PS', performances: 2,
      issuedAt: '2026-01-01T00:00:00.000Z', expiresAt: '2027-07-01T00:00:00.000Z',
    };
    const n1 = await nextLicenceNumber(db, 2026);
    await insertLicence(db, { ...base, licenceNumber: n1 });
    await expect(insertLicence(db, { ...base, licenceNumber: n1 })).rejects.toThrow();
    const n2 = await nextLicenceNumber(db, 2026);
    await insertLicence(db, { ...base, licenceNumber: n2, amendsLicenceNumber: n1 });
    const row = await db.prepare('SELECT amends_licence_number a FROM licences WHERE licence_number = ?')
      .bind(n2).first<{ a: string }>();
    expect(row?.a).toBe(n1);
  });
});

describe('promo credits', () => {
  it('can be redeemed once only', async () => {
    const earned = await order('cs_a');
    const used = await order('cs_b');
    await createPromoCredit(db, 'PERUSAL-ABC', earned, 5000);
    await expect(createPromoCredit(db, 'PERUSAL-ABC', earned, 5000)).rejects.toThrow();
    expect(await redeemPromoCredit(db, 'PERUSAL-ABC', used)).toBe(true);
    expect(await redeemPromoCredit(db, 'PERUSAL-ABC', used)).toBe(false);
    expect(await redeemPromoCredit(db, 'NOPE', used)).toBe(false);
  });
});
