// C-17: the webhook reads the buyer's answers from the session metadata, falls back to the old Stripe custom
// fields for sessions made before the questions moved to our page, and rebuilds a missing order with them.
// Also the order columns (migration 0008) in db.ts.
import { resolve } from 'node:path';
import Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import type { Catalogue } from '../../src/lib/catalogue';
import { createPendingOrder, getOrderById, updateOrderDetails, type D1Database, type OrderRow } from '../../src/lib/db';
import { handleWebhook, detailsFromSession, type WebhookEnv } from '../../src/lib/webhook-handler';
import { resetDb } from './helpers/d1';

vi.mock('../../src/lib/catalogue', () => ({ getCatalogue: () => { throw new Error('use deps.catalogue'); } }));

const catalogue = buildCatalogue(resolve(__dirname, '../..')) as Catalogue;
const products = Object.values(catalogue.products);
const pkg = products.find((p) => p.kind === 'package')!;
const choreo = products.find((p) => p.kind === 'choreography')!;
const SECRET = 'whsec_test_fake_secret';
const stripe = new Stripe('sk_test_fake');
const ORDER_ID = 'ord_00000000-0000-4000-8000-0000000000c7';

let db: D1Database;
let dispose: () => Promise<void>;
beforeAll(async () => {
  const proxy = await getPlatformProxy<{ DB: any }>({ persist: false });
  db = proxy.env.DB;
  dispose = proxy.dispose;
}, 60000);
afterAll(async () => { await dispose?.(); });
beforeEach(async () => {
  await resetDb(db);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

const noFetch = (async () => new Response('{}', { status: 500 })) as unknown as typeof fetch;
const env = (): WebhookEnv => ({ DB: db, STRIPE_SECRET_KEY: 'sk_test_fake', STRIPE_WEBHOOK_SECRET: SECRET });

type Obj = Record<string, unknown>;
const ANSWERS = {
  school: 'St Test Primary', contactName: 'Pat Smith', state: 'nsw', howHeard: 'other', howHeardOther: 'A friend',
  performanceDates: '12 and 13 June', performanceVenue: 'School hall',
};

function session(over: Obj = {}, md: Obj = {}): Obj {
  return {
    id: 'cs_test_1', object: 'checkout.session', mode: 'payment', payment_status: 'paid', status: 'complete',
    amount_total: pkg.unitAmount, currency: 'aud', customer_email: 'pat@school.example',
    customer_details: { email: 'pat@school.example', name: 'Whoever pays' }, custom_fields: [],
    metadata: { orderId: ORDER_ID, sku: pkg.sku, performances: '2', includedPerformances: '2', ...ANSWERS, ...md },
    payment_intent: 'pi_test_1', invoice: 'in_test_1', livemode: false, ...over,
  };
}
const event = (type: string, object: Obj, id = 'evt_c17_1'): Obj => ({
  id, object: 'event', api_version: '2026-11-18.endive', created: Math.floor(Date.now() / 1000), livemode: false,
  pending_webhooks: 1, request: { id: null, idempotency_key: null }, type, data: { object },
});
const deliver = (evt: Obj) => {
  const payload = JSON.stringify(evt);
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
  return handleWebhook(
    new Request('https://example.test/api/webhook', { method: 'POST', headers: { 'stripe-signature': header }, body: payload }),
    env(), { catalogue, steps: [], fetch: noFetch },
  );
};
const order = async () => (await getOrderById(db, ORDER_ID)) as OrderRow;
const answerColumns = (o: OrderRow) => ({
  email: o.customer_email, school: o.school_name, contact: o.contact_name, how: o.how_heard, other: o.how_heard_other,
  dates: o.performance_dates, venue: o.performance_venue, details: o.performance_details,
});
async function pending(over: Obj = {}) {
  return createPendingOrder(db, {
    id: ORDER_ID, stripeSessionId: 'cs_test_1', customerEmail: '', schoolName: '', performances: 2,
    items: [{ sku: pkg.sku, quantity: 1, unitAmount: pkg.unitAmount }], amountTotal: pkg.unitAmount, ...over,
  } as any);
}

describe('webhook: answers from the session metadata', () => {
  it('a C-17 session (metadata, contact email as customer_email, no custom fields) fills every column', async () => {
    await pending();
    expect((await deliver(event('checkout.session.completed', session()))).status).toBe(200);
    const o = await order();
    expect(o.status).toBe('fulfilled');
    expect(answerColumns(o)).toEqual({
      email: 'pat@school.example', school: 'St Test Primary', contact: 'Pat Smith', how: 'other', other: 'A friend',
      dates: '12 and 13 June', venue: 'School hall', details: 'Dates: 12 and 13 June. Venue: School hall',
    });
  });

  it('metadata wins over a custom field when a session somehow has both', async () => {
    await pending();
    const s = session({ custom_fields: [{ key: 'schoolname', type: 'text', text: { value: 'Field School' } }, { key: 'datesandvenue', type: 'text', text: { value: 'old text' } }] });
    await deliver(event('checkout.session.completed', s));
    const o = await order();
    expect([o.school_name, o.performance_details]).toEqual(['St Test Primary', 'Dates: 12 and 13 June. Venue: School hall']);
  });

  it('an unpaid (async) session keeps the answers too', async () => {
    await pending();
    await deliver(event('checkout.session.completed', session({ payment_status: 'unpaid', invoice: null })));
    const o = await order();
    expect(o.status).toBe('pending');
    expect([o.contact_name, o.how_heard, o.performance_venue]).toEqual(['Pat Smith', 'other', 'School hall']);
  });

  it('a reduced-form session (no dates, venue or other text) leaves those columns empty', async () => {
    await pending({ performances: 1, items: [{ sku: choreo.sku, quantity: 1, unitAmount: choreo.unitAmount }], amountTotal: choreo.unitAmount });
    const md = { sku: choreo.sku, performances: '1', school: 'S', contactName: 'C', howHeard: 'school', howHeardOther: undefined, performanceDates: undefined, performanceVenue: undefined };
    await deliver(event('checkout.session.completed', session({ amount_total: choreo.unitAmount }, md)));
    const o = await order();
    expect(answerColumns(o)).toMatchObject({ school: 'S', contact: 'C', how: 'school', other: null, dates: null, venue: null, details: null });
  });

  it('detailsFromSession drops metadata that does not fit instead of trusting it', () => {
    const d = detailsFromSession(session({}, { howHeard: 'bing', performanceDates: 'x'.repeat(201), school: ' ' }) as any);
    expect(d).toMatchObject({ howHeard: null, howHeardOther: null, performanceDates: null, schoolName: null, performanceVenue: 'School hall' });
  });
});

describe('webhook: sessions made before the questions moved to our page (old custom fields)', () => {
  const oldSession = (over: Obj = {}) => session({
    customer_email: null, customer_details: { email: 'old@buyer.example' },
    custom_fields: [
      { key: 'schoolname', type: 'text', text: { value: '  Old Primary School ' } },
      { key: 'datesandvenue', type: 'text', text: { value: '3 June, the hall' } },
    ],
    metadata: { orderId: ORDER_ID, sku: pkg.sku, performances: '2', includedPerformances: '2' }, ...over,
  });

  it('reads the school, and dates and venue as one text; the new columns stay empty', async () => {
    await pending();
    expect((await deliver(event('checkout.session.completed', oldSession()))).status).toBe(200);
    const o = await order();
    expect(o.status).toBe('fulfilled');
    expect(answerColumns(o)).toEqual({
      email: 'old@buyer.example', school: 'Old Primary School', contact: null, how: null, other: null, dates: null, venue: null, details: '3 June, the hall',
    });
  });

  it('a missing order is rebuilt from an old session and still gets its school', async () => {
    expect((await deliver(event('checkout.session.completed', oldSession()))).status).toBe(200);
    const o = await order();
    expect([o.status, o.school_name, o.contact_name]).toEqual(['fulfilled', 'Old Primary School', null]);
  });
});

describe('webhook: rebuilding the order from the session carries the answers', () => {
  it('a missing pending row is rebuilt with contact email, school, contact, how heard, dates and venue', async () => {
    expect((await deliver(event('checkout.session.completed', session()))).status).toBe(200);
    const o = await order();
    expect(o.status).toBe('fulfilled');
    expect(answerColumns(o)).toEqual({
      email: 'pat@school.example', school: 'St Test Primary', contact: 'Pat Smith', how: 'other', other: 'A friend',
      dates: '12 and 13 June', venue: 'School hall', details: 'Dates: 12 and 13 June. Venue: School hall',
    });
  });

  it('a rebuild from an async-failed or unpaid event keeps them as well', async () => {
    await deliver(event('checkout.session.completed', session({ payment_status: 'unpaid', invoice: null })));
    const o = await order();
    expect(o.status).toBe('pending');
    expect([o.customer_email, o.contact_name, o.performance_dates]).toEqual(['pat@school.example', 'Pat Smith', '12 and 13 June']);
  });
});

describe('orders columns (migration 0008)', () => {
  it('are additive, nullable and empty for an order made without them', async () => {
    const cols = (await db.prepare('PRAGMA table_info(orders)').all<{ name: string; notnull: number; dflt_value: unknown }>()).results;
    for (const name of ['contact_name', 'how_heard', 'how_heard_other', 'performance_dates', 'performance_venue']) {
      const c = cols.find((x) => x.name === name);
      expect(c, name).toBeTruthy();
      expect(c!.notnull).toBe(0);
    }
    const id = await createPendingOrder(db, {
      stripeSessionId: 'cs_x', customerEmail: 'a@b.co', schoolName: 'S', performances: 1,
      items: [{ sku: pkg.sku, quantity: 1, unitAmount: 1 }], amountTotal: 1,
    });
    const o = (await getOrderById(db, id))!;
    expect([o.contact_name, o.how_heard, o.how_heard_other, o.performance_dates, o.performance_venue, o.performance_details]).toEqual([null, null, null, null, null, null]);
  });

  it('createPendingOrder writes them, and updateOrderDetails fills only what it is given', async () => {
    const id = await createPendingOrder(db, {
      stripeSessionId: 'cs_y', customerEmail: 'a@b.co', schoolName: 'S', performances: 1, contactName: 'C', state: 'vic', howHeard: 'google',
      performanceDates: 'D', performanceVenue: 'V', performanceDetails: 'Dates: D. Venue: V',
      items: [{ sku: pkg.sku, quantity: 1, unitAmount: 1 }], amountTotal: 1,
    });
    // Null or empty leaves a value as it is (a session without answers cannot erase them).
    await updateOrderDetails(db, id, { contactName: null, howHeard: '', performanceDates: undefined });
    let o = (await getOrderById(db, id))!;
    expect([o.contact_name, o.how_heard, o.performance_dates, o.performance_venue]).toEqual(['C', 'google', 'D', 'V']);
    await updateOrderDetails(db, id, { contactName: 'C2', howHeard: 'other', howHeardOther: 'X', performanceVenue: 'V2' });
    o = (await getOrderById(db, id))!;
    expect([o.contact_name, o.how_heard, o.how_heard_other, o.performance_dates, o.performance_venue]).toEqual(['C2', 'other', 'X', 'D', 'V2']);
  });
});
