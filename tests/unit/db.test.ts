import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import type { D1Database } from '../../src/lib/db';
import {
  createPendingOrder, createPromoCredit, getOrderBySession, insertLicence, markEventProcessed,
  markOrderPaid, nextLicenceNumber, redeemPromoCredit,
} from '../../src/lib/db';

let db: D1Database;
let dispose: () => Promise<void>;

const sql = readFileSync(new URL('../../migrations/0001_init.sql', import.meta.url), 'utf8')
  .replace(/--.*$/gm, '')
  .split(';')
  .map((s) => s.trim())
  .filter(Boolean);

beforeAll(async () => {
  const proxy = await getPlatformProxy<{ DB: any }>({ persist: false });
  db = proxy.env.DB;
  dispose = proxy.dispose;
}, 60000);

afterAll(async () => {
  await dispose?.();
});

beforeEach(async () => {
  await db.batch(
    ['promo_credits', 'licences', 'processed_events', 'licence_counters', 'orders'].map((t) =>
      db.prepare(`DROP TABLE IF EXISTS ${t}`),
    ),
  );
  await db.batch(sql.map((s) => db.prepare(s)));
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
