import { resolve } from 'node:path';
import Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import type { Catalogue } from '../../src/lib/catalogue';
import {
  createPendingOrder, getOrderById, type D1Database, type LicenceRow, type OrderRow,
} from '../../src/lib/db';
import { addMonthsUtc, type FulfilmentJob, type FulfilmentStep } from '../../src/lib/fulfilment';
import { handleWebhook, normaliseLicenceNumber, type WebhookEnv } from '../../src/lib/webhook-handler';
import { resetDb } from './helpers/d1';

// The generated catalogue.json only exists after a build; tests inject the catalogue.
vi.mock('../../src/lib/catalogue', () => ({ getCatalogue: () => { throw new Error('use deps.catalogue'); } }));

const catalogue = buildCatalogue(resolve(__dirname, '../..')) as Catalogue;
const products = Object.values(catalogue.products);
const pkg = products.find((p) => p.kind === 'package')!;
const lic = products.find((p) => p.kind === 'licence')!;
const perusal = products.find((p) => p.kind === 'perusal')!;
const choreo = products.find((p) => p.kind === 'choreography')!;

const SECRET = 'whsec_test_fake_secret';
const stripe = new Stripe('sk_test_fake');

let db: D1Database;
let dispose: () => Promise<void>;
beforeAll(async () => {
  const proxy = await getPlatformProxy<{ DB: any }>({ persist: false });
  db = proxy.env.DB;
  dispose = proxy.dispose;
}, 60000);
afterAll(async () => { await dispose?.(); });

let logs: Record<string, unknown>[] = [];
beforeEach(async () => {
  await resetDb(db);
  logs = [];
  vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
    try { logs.push(JSON.parse(String(line))); } catch { /* not ours */ }
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  fetchCalls = 0;
});

// No Stripe HTTP call may happen in the webhook: count any that do.
let fetchCalls = 0;
const mockFetch = (async () => { fetchCalls++; return new Response('{}', { status: 500 }); }) as unknown as typeof fetch;

const env = (over: Partial<WebhookEnv> = {}): WebhookEnv => ({
  DB: db, STRIPE_SECRET_KEY: 'sk_test_fake', STRIPE_WEBHOOK_SECRET: SECRET, ...over,
});

/** A D1 stand-in that fails the test if touched. */
const forbiddenDb = new Proxy({}, { get() { throw new Error('DB must not be accessed'); } }) as D1Database;

type Obj = Record<string, unknown>;
const ORDER_ID = 'ord_00000000-0000-4000-8000-000000000001';

function session(over: Obj = {}, md: Obj = {}): Obj {
  return {
    id: 'cs_test_1',
    object: 'checkout.session',
    mode: 'payment',
    payment_status: 'paid',
    status: 'complete',
    amount_total: pkg.unitAmount,
    currency: 'aud',
    customer_email: null,
    customer_details: { email: 'buyer@example.com', name: 'Buyer' },
    custom_fields: [
      { key: 'schoolname', type: 'text', text: { value: '  Test Primary School ' } },
    ],
    metadata: { orderId: ORDER_ID, sku: pkg.sku, performances: '2', includedPerformances: '2', ...md },
    payment_intent: 'pi_test_1',
    invoice: 'in_test_1',
    livemode: false,
    ...over,
  };
}

function event(type: string, object: Obj, id = 'evt_test_1', over: Obj = {}): Obj {
  return {
    id, object: 'event', api_version: '2026-11-18.endive', created: Math.floor(Date.now() / 1000),
    livemode: false, pending_webhooks: 1, request: { id: null, idempotency_key: null }, type,
    data: { object }, ...over,
  };
}

function signedRequest(payload: string, opts: { secret?: string; timestamp?: number; header?: string | null } = {}) {
  const header = opts.header !== undefined ? opts.header : stripe.webhooks.generateTestHeaderString({
    payload, secret: opts.secret ?? SECRET, timestamp: opts.timestamp,
  });
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (header !== null) headers['stripe-signature'] = header;
  return new Request('https://example.test/api/webhook', { method: 'POST', headers, body: payload });
}

const deliver = (evt: Obj, opts: { steps?: FulfilmentStep[]; env?: WebhookEnv; now?: () => Date } = {}) =>
  handleWebhook(signedRequest(JSON.stringify(evt)), opts.env ?? env(), {
    catalogue, steps: opts.steps ?? [], fetch: mockFetch, now: opts.now,
  });

async function pendingOrder(o: { sku?: string; performances?: number; sessionId?: string; id?: string } = {}) {
  const p = catalogue.products[o.sku ?? pkg.sku];
  const performances = o.performances ?? (p.kind === 'package' ? 2 : 1);
  const quantity = p.kind === 'licence' ? performances : 1;
  return createPendingOrder(db, {
    id: o.id ?? ORDER_ID,
    stripeSessionId: o.sessionId ?? 'cs_test_1',
    customerEmail: '',
    schoolName: '',
    performances,
    items: [{ sku: p.sku, quantity, unitAmount: p.unitAmount }],
    amountTotal: p.unitAmount * quantity,
  });
}

const order = async (id = ORDER_ID) => (await getOrderById(db, id)) as OrderRow;
const licences = async () =>
  (await db.prepare('SELECT * FROM licences ORDER BY licence_number').all<LicenceRow>()).results;
const eventRow = (id: string) =>
  db.prepare('SELECT * FROM processed_events WHERE event_id = ?').bind(id).first<{ state: string }>();

describe('signature', () => {
  it('valid signature: 200 and the order is fulfilled with a licence number', async () => {
    await pendingOrder();
    const res = await deliver(event('checkout.session.completed', session()));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });

    const o = await order();
    expect(o.status).toBe('fulfilled');
    expect(o.customer_email).toBe('buyer@example.com');
    expect(o.school_name).toBe('Test Primary School');
    expect(o.stripe_payment_intent_id).toBe('pi_test_1');
    expect(o.stripe_invoice_id).toBe('in_test_1');
    expect(o.licence_number).toMatch(/^EP-\d{4}-0001$/);

    const [l] = await licences();
    expect(l.licence_number).toBe(o.licence_number);
    expect(l.musical_slug).toBe(pkg.musical);
    expect(l.school_name).toBe('Test Primary School');
    expect(l.performances).toBe(2);
    expect(l.amends_licence_number).toBeNull();
    expect(l.expires_at).toBe(addMonthsUtc(new Date(l.issued_at), catalogue.licence.validityMonths).toISOString());
    expect((await eventRow('evt_test_1'))?.state).toBe('done');
    expect(fetchCalls).toBe(0);
  });

  it('logs one structured line per event, with no PII', async () => {
    await pendingOrder();
    await deliver(event('checkout.session.completed', session()));
    const last = logs.at(-1)!;
    expect(last).toMatchObject({
      src: 'webhook', type: 'checkout.session.completed', eventId: 'evt_test_1', orderId: ORDER_ID, outcome: 'fulfilled',
    });
    const all = JSON.stringify(logs);
    expect(all).not.toContain('buyer@example.com');
    expect(all).not.toContain('Test Primary School');
  });

  const rejects = async (req: Request, e = env({ DB: forbiddenDb })) => {
    const res = await handleWebhook(req, e, { catalogue, steps: [], fetch: mockFetch });
    expect(res.status).toBe(400);
    expect(await res.text()).toBe('invalid signature');
  };

  it('tampered body: 400, no DB access', async () => {
    const payload = JSON.stringify(event('checkout.session.completed', session()));
    const header = stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
    await rejects(signedRequest(payload.replace(String(pkg.unitAmount), '1'), { header }));
  });

  it('stale timestamp (older than 300 s): 400', async () => {
    const payload = JSON.stringify(event('checkout.session.completed', session()));
    await rejects(signedRequest(payload, { timestamp: Math.floor(Date.now() / 1000) - 301 }));
  });

  it('wrong secret: 400', async () => {
    const payload = JSON.stringify(event('checkout.session.completed', session()));
    await rejects(signedRequest(payload, { secret: 'whsec_test_other' }));
  });

  it('missing or garbage header: 400', async () => {
    const payload = JSON.stringify(event('checkout.session.completed', session()));
    await rejects(signedRequest(payload, { header: null }));
    await rejects(signedRequest(payload, { header: 't=1,v1=deadbeef' }));
  });

  it('missing webhook secret: 500, no DB access', async () => {
    const payload = JSON.stringify(event('checkout.session.completed', session()));
    const res = await handleWebhook(signedRequest(payload), env({ DB: forbiddenDb, STRIPE_WEBHOOK_SECRET: undefined }),
      { catalogue, steps: [] });
    expect(res.status).toBe(500);
  });

  it('a live key is refused: 500, no DB access', async () => {
    const payload = JSON.stringify(event('checkout.session.completed', session()));
    for (const key of ['sk_live_fake', 'rk_live_fake', undefined]) {
      const res = await handleWebhook(signedRequest(payload), env({ DB: forbiddenDb, STRIPE_SECRET_KEY: key }),
        { catalogue, steps: [] });
      expect(res.status).toBe(500);
    }
  });

  it('a livemode event is refused while live is not allowed: 500, no DB access', async () => {
    const payload = JSON.stringify(event('checkout.session.completed', session(), 'evt_live', { livemode: true }));
    const res = await handleWebhook(signedRequest(payload), env({ DB: forbiddenDb }), { catalogue, steps: [] });
    expect(res.status).toBe(500);
  });

  it('405 for anything but POST', async () => {
    const res = await handleWebhook(new Request('https://example.test/api/webhook'), env({ DB: forbiddenDb }));
    expect(res.status).toBe(405);
  });
});

describe('idempotency', () => {
  it('the same event replayed: duplicate:true and no second licence', async () => {
    await pendingOrder();
    const evt = event('checkout.session.completed', session());
    expect((await deliver(evt)).status).toBe(200);
    const res = await deliver(evt);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, duplicate: true });
    expect(await licences()).toHaveLength(1);
  });

  it('two concurrent deliveries of one event: handled once', async () => {
    await pendingOrder();
    let runs = 0;
    const steps = [{ name: 'count', run: async () => { runs++; } }];
    const evt = event('checkout.session.completed', session());
    const res = await Promise.all([deliver(evt, { steps }), deliver(evt, { steps })]);
    // The loser sees either the finished claim (200 duplicate) or the live one (409, retried later).
    const bodies = await Promise.all(res.map((r) => r.json()));
    expect(res.map((r) => r.status)).toContain(200);
    expect(bodies).toContainEqual({ received: true });
    expect(bodies.filter((b) => b.duplicate || b.retry)).toHaveLength(1);
    expect(runs).toBe(1);
    expect(await licences()).toHaveLength(1);
    expect((await order()).status).toBe('fulfilled');
  });

  it('two events for one order (completed, then async_payment_succeeded): one licence', async () => {
    await pendingOrder();
    let runs = 0;
    const steps = [{ name: 'email', run: async () => { runs++; } }];
    expect((await deliver(event('checkout.session.completed', session()), { steps })).status).toBe(200);
    const res = await deliver(event('checkout.session.async_payment_succeeded', session(), 'evt_test_2'), { steps });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect(await licences()).toHaveLength(1);
    expect(runs).toBe(1);
    expect(logs.at(-1)).toMatchObject({ outcome: 'already_fulfilled', eventId: 'evt_test_2' });
  });

  it('two different events for one order at the same time: one licence, steps run once', async () => {
    await pendingOrder();
    let runs = 0;
    const steps = [{ name: 'email', run: async () => { runs++; await new Promise((r) => setTimeout(r, 30)); } }];
    const res = await Promise.all([
      deliver(event('checkout.session.completed', session()), { steps }),
      deliver(event('checkout.session.async_payment_succeeded', session(), 'evt_test_2'), { steps }),
    ]);
    const statuses = res.map((r) => r.status);
    expect(statuses).toContain(200);
    expect(statuses.every((s) => s === 200 || s === 409)).toBe(true);
    expect(runs).toBe(1);
    expect(await licences()).toHaveLength(1);
    // A 409 delivery released its claim, so Stripe's retry is handled (as already fulfilled).
    for (const [i, r] of res.entries()) {
      if (r.status === 409) {
        const id = i === 0 ? 'evt_test_1' : 'evt_test_2';
        expect(await eventRow(id)).toBeNull();
      }
    }
  });

  it('a step that throws once: 500 and the claim is released; the retry succeeds with exactly one licence', async () => {
    await pendingOrder();
    let thrown = false;
    let sideEffects = 0;
    const seen: (string | null)[] = [];
    const steps: FulfilmentStep[] = [
      { name: 'pdf', repeatable: true, run: async (j: FulfilmentJob) => { seen.push(j.licence?.licence_number ?? null); j.outputs.pdf = 1; } },
      { name: 'email', run: async (j) => { expect(j.outputs.pdf).toBe(1); sideEffects++; } },
      { name: 'flaky', run: async () => { if (!thrown) { thrown = true; throw new Error('boom'); } } },
    ];
    const evt = event('checkout.session.completed', session());

    const first = await deliver(evt, { steps });
    expect(first.status).toBe(500);
    expect(await eventRow('evt_test_1')).toBeNull();
    let o = await order();
    expect(o.status).toBe('paid');
    expect(o.fulfil_lock_until).toBeNull();
    expect(logs.at(-1)).toMatchObject({ outcome: 'error', orderId: ORDER_ID });

    const retry = await deliver(evt, { steps });
    expect(retry.status).toBe(200);
    o = await order();
    expect(o.status).toBe('fulfilled');
    expect(await licences()).toHaveLength(1);
    expect(seen).toEqual([o.licence_number, o.licence_number]);
    expect(sideEffects).toBe(1);
    expect((await eventRow('evt_test_1'))?.state).toBe('done');
  });

  it('an abandoned claim (Worker killed mid-handler) is taken over after the lease', async () => {
    await pendingOrder();
    const stale = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    await db.prepare(`INSERT INTO processed_events (event_id, type, processed_at, state)
      VALUES ('evt_test_1', 'checkout.session.completed', ?, 'processing')`).bind(stale).run();
    const res = await deliver(event('checkout.session.completed', session()));
    expect(res.status).toBe(200);
    expect((await order()).status).toBe('fulfilled');
  });

  it('a fresh in-progress claim gets 409 so Stripe retries later', async () => {
    await pendingOrder();
    await db.prepare(`INSERT INTO processed_events (event_id, type, processed_at, state)
      VALUES ('evt_test_1', 'checkout.session.completed', ?, 'processing')`).bind(new Date().toISOString()).run();
    const res = await deliver(event('checkout.session.completed', session()));
    expect(res.status).toBe(409);
    expect((await order()).status).toBe('pending');
  });

  it('unknown event types: 200, ignored but recorded', async () => {
    const res = await deliver(event('customer.created', { id: 'cus_1', object: 'customer' }, 'evt_other'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect((await eventRow('evt_other'))?.state).toBe('done');
    expect(logs.at(-1)).toMatchObject({ outcome: 'ignored', type: 'customer.created' });
  });
});

describe('checkout events', () => {
  it('a missing pending row is rebuilt from metadata and the catalogue', async () => {
    const res = await deliver(event('checkout.session.completed',
      session({ amount_total: pkg.unitAmount + 2 * lic.unitAmount }, { performances: '4' })));
    expect(res.status).toBe(200);
    const o = await order();
    expect(o.status).toBe('fulfilled');
    expect(o.stripe_session_id).toBe('cs_test_1');
    expect(o.performances).toBe(4);
    expect(JSON.parse(o.items_json)).toEqual([
      { sku: pkg.sku, quantity: 1, unitAmount: pkg.unitAmount },
      { sku: lic.sku, quantity: 2, unitAmount: lic.unitAmount },
    ]);
    expect(o.amount_total).toBe(pkg.unitAmount + 2 * lic.unitAmount);
    expect((await licences())[0].performances).toBe(4);
    expect(logs.some((l) => l.outcome === 'order_rebuilt')).toBe(true);
  });

  it('C-14: a rebuilt perusal order keeps the musical from the metadata; an unmapped one fails and retries', async () => {
    const meta = { sku: perusal.sku, performances: '1', perusalMusical: 'whenigrowup' };
    expect((await deliver(event('checkout.session.completed', session({ amount_total: perusal.unitAmount }, meta)), { steps: [] })).status).toBe(200);
    expect((await order()).perusal_musical).toBe('whenigrowup');

    await resetDb(db);
    const bad = await deliver(event('checkout.session.completed',
      session({ amount_total: perusal.unitAmount }, { ...meta, perusalMusical: 'not-a-musical' }), 'evt_unmapped'), { steps: [] });
    expect(bad.status).toBe(500);
    expect(await getOrderById(db, ORDER_ID)).toBeNull();
  });

  it('a session without our metadata (e.g. a Dashboard Payment Link) is ignored', async () => {
    const res = await deliver(event('checkout.session.completed', session({ metadata: {} })));
    expect(res.status).toBe(200);
    expect(await getOrderById(db, ORDER_ID)).toBeNull();
    expect(logs.at(-1)).toMatchObject({ outcome: 'ignored_not_our_session' });
  });

  it('unpaid (async method) records details, then async_payment_succeeded fulfils', async () => {
    await pendingOrder();
    const unpaid = session({
      payment_status: 'unpaid', payment_intent: 'pi_test_1', invoice: null,
      custom_fields: [
        { key: 'schoolname', type: 'text', text: { value: 'Async PS' } },
        { key: 'datesandvenue', type: 'text', text: { value: '3 June, hall' } },
      ],
    });
    expect((await deliver(event('checkout.session.completed', unpaid))).status).toBe(200);
    let o = await order();
    expect(o.status).toBe('pending');
    expect(o.customer_email).toBe('buyer@example.com');
    expect(o.school_name).toBe('Async PS');
    expect(o.performance_details).toBe('3 June, hall');
    expect(await licences()).toHaveLength(0);

    const paid = { ...unpaid, payment_status: 'paid', invoice: 'in_test_9' };
    expect((await deliver(event('checkout.session.async_payment_succeeded', paid, 'evt_test_2'))).status).toBe(200);
    o = await order();
    expect(o.status).toBe('fulfilled');
    expect(o.stripe_invoice_id).toBe('in_test_9');
    expect(await licences()).toHaveLength(1);
  });

  it('async_payment_failed marks the order failed (and never regresses a fulfilled one)', async () => {
    await pendingOrder();
    expect((await deliver(event('checkout.session.async_payment_failed',
      session({ payment_status: 'unpaid' })))).status).toBe(200);
    expect((await order()).status).toBe('failed');
    expect(await licences()).toHaveLength(0);

    await resetDb(db);
    await pendingOrder();
    await deliver(event('checkout.session.completed', session()));
    await deliver(event('checkout.session.async_payment_failed', session(), 'evt_test_2'));
    expect((await order()).status).toBe('fulfilled');
  });

  describe('checkout.session.expired (C-12)', () => {
    const expired = (over: Obj = {}, md: Obj = {}) => session({ status: 'expired', payment_status: 'unpaid', payment_intent: null, invoice: null, ...over }, md);
    const EXPIRED = 'checkout.session.expired';

    it('marks a pending order failed, with one structured log line and no Stripe call', async () => {
      await pendingOrder();
      expect((await deliver(event(EXPIRED, expired()))).status).toBe(200);
      const o = await order();
      expect(o.status).toBe('failed');
      expect(o.customer_email).toBe('');
      expect(await licences()).toHaveLength(0);
      expect(logs.find((l) => l.outcome === 'failed')).toMatchObject({ orderId: ORDER_ID, type: EXPIRED });
      expect(fetchCalls).toBe(0);
    });

    it('finds the order by the session id when the metadata is missing', async () => {
      await pendingOrder();
      expect((await deliver(event(EXPIRED, { ...expired(), metadata: {} }))).status).toBe(200);
      expect((await order()).status).toBe('failed');
    });

    it('finds the order by metadata.orderId only when that order belongs to this session', async () => {
      await pendingOrder({ sessionId: 'cs_test_other' });
      expect((await deliver(event(EXPIRED, expired({ id: 'cs_test_1' })))).status).toBe(200);
      expect((await order()).status).toBe('pending');
      expect(logs.some((l) => l.outcome === 'order_not_found')).toBe(true);
    });

    it.each(['paid', 'fulfilled', 'refunded'] as const)('changes nothing for a %s order', async (status) => {
      await pendingOrder();
      await deliver(event('checkout.session.completed', session()));
      if (status === 'paid') {
        await db.prepare(`UPDATE orders SET status = 'paid' WHERE id = ?`).bind(ORDER_ID).run();
      } else if (status === 'refunded') {
        await db.prepare(`UPDATE orders SET status = 'refunded' WHERE id = ?`).bind(ORDER_ID).run();
      }
      const before = await order();
      expect(before.status).toBe(status);
      expect((await deliver(event(EXPIRED, expired(), 'evt_test_exp'))).status).toBe(200);
      expect(await order()).toEqual(before);
      expect(logs.some((l) => l.outcome === 'unchanged')).toBe(true);
    });

    it('a replay is a no-op: duplicate event 200, nothing runs twice', async () => {
      await pendingOrder();
      const evt = event(EXPIRED, expired());
      expect((await deliver(evt)).status).toBe(200);
      const first = await order();
      const again = await deliver(evt);
      expect(again.status).toBe(200);
      expect(await again.json()).toMatchObject({ received: true, duplicate: true });
      expect(await order()).toEqual(first);
      // A second event id for the same session is also harmless.
      expect((await deliver(event(EXPIRED, expired(), 'evt_test_exp2'))).status).toBe(200);
      expect((await order()).status).toBe('failed');
      expect((await order()).updated_at).toBe(first.updated_at);
    });

    it('an unknown session, or one without our metadata, gets 200 and writes nothing', async () => {
      expect((await deliver(event(EXPIRED, expired({ id: 'cs_test_unknown' }, { orderId: 'ord_nope' })))).status).toBe(200);
      expect((await deliver(event(EXPIRED, { ...expired({ id: 'cs_test_link' }), metadata: {} }, 'evt_test_2'))).status).toBe(200);
      expect((await deliver(event(EXPIRED, { ...expired({ id: 'cs_test_null' }), metadata: null }, 'evt_test_3'))).status).toBe(200);
      expect(await getOrderById(db, 'ord_nope')).toBeNull();
      const n = await db.prepare('SELECT COUNT(*) n FROM orders').first<{ n: number }>();
      expect(n?.n).toBe(0);
      const done = await db.prepare(`SELECT COUNT(*) n FROM processed_events WHERE state = 'done'`).first<{ n: number }>();
      expect(done?.n).toBe(3);
    });

    it('does not rebuild a missing order (unlike completed events)', async () => {
      expect((await deliver(event(EXPIRED, expired()))).status).toBe(200);
      expect(await getOrderById(db, ORDER_ID)).toBeNull();
    });

    it('a completed event after an expiry still fulfils the order (same as invoice.voided then paid)', async () => {
      await pendingOrder();
      await deliver(event(EXPIRED, expired()));
      expect((await order()).status).toBe('failed');
      expect((await deliver(event('checkout.session.completed', session(), 'evt_test_2'))).status).toBe(200);
      const o = await order();
      expect(o.status).toBe('fulfilled');
      expect(o.customer_email).toBe('buyer@example.com');
      expect(await licences()).toHaveLength(1);
    });
  });

  it('perusal and choreography skus get no licence, but steps still run', async () => {
    for (const p of [perusal, choreo]) {
      await resetDb(db);
      await pendingOrder({ sku: p.sku });
      let job: FulfilmentJob | undefined;
      const steps = [{ name: 'capture', run: async (j: FulfilmentJob) => { job = j; } }];
      const res = await deliver(event('checkout.session.completed',
        session({ amount_total: p.unitAmount }, { sku: p.sku, performances: '1' })), { steps });
      expect(res.status).toBe(200);
      const o = await order();
      expect(o.status).toBe('fulfilled');
      expect(o.licence_number).toBeNull();
      expect(await licences()).toHaveLength(0);
      expect(job?.product.sku).toBe(p.sku);
      expect(job?.licence).toBeNull();
    }
  });

  it('a licence sku amends an existing licence; an unknown number is kept but not linked', async () => {
    await pendingOrder({ sessionId: 'cs_test_0', id: 'ord_first' });
    await deliver(event('checkout.session.completed',
      session({ id: 'cs_test_0' }, { orderId: 'ord_first' }), 'evt_first'));
    const first = (await order('ord_first')).licence_number!;

    await pendingOrder({ sku: lic.sku, performances: 3 });
    let job: FulfilmentJob | undefined;
    const steps = [{ name: 'capture', run: async (j: FulfilmentJob) => { job = j; } }];
    await deliver(event('checkout.session.completed', session(
      { amount_total: 3 * lic.unitAmount,
        custom_fields: [
          { key: 'schoolname', type: 'text', text: { value: ' test  PRIMARY school. ' } },
          { key: 'licencenumber', type: 'text', text: { value: ` ${first.toLowerCase()} ` } },
        ] },
      { sku: lic.sku, performances: '3' },
    )), { steps });
    const o = await order();
    expect(o.status).toBe('fulfilled');
    expect(o.existing_licence_number).toBe(first);
    const l = (await licences()).find((x) => x.order_id === ORDER_ID)!;
    expect(l.amends_licence_number).toBe(first);
    expect(l.musical_slug).toBe(pkg.musical);
    expect(l.performances).toBe(3);
    expect(job?.amendedLicence?.licence_number).toBe(first);

    // Unknown (e.g. Wix-era) number: stored on the order, licence row not linked.
    await resetDb(db);
    await pendingOrder({ sku: lic.sku, performances: 1 });
    await deliver(event('checkout.session.completed', session(
      { amount_total: lic.unitAmount }, { sku: lic.sku, performances: '1', licenceNumber: 'EP-2024-0042' })));
    expect((await order()).existing_licence_number).toBe('EP-2024-0042');
    const [u] = await licences();
    expect(u.amends_licence_number).toBeNull();
    expect(u.musical_slug).toBe('');
    expect(logs.some((x) => x.outcome === 'amend_target_unknown')).toBe(true);
  });

  it('records Stripe amount_total (e.g. after a promotion code) and logs the mismatch', async () => {
    await pendingOrder();
    await deliver(event('checkout.session.completed', session({ amount_total: pkg.unitAmount - 5000 })));
    const o = await order();
    expect(o.status).toBe('fulfilled');
    expect(o.amount_total).toBe(pkg.unitAmount - 5000);
    expect(logs.find((l) => l.outcome === 'amount_mismatch')).toMatchObject({
      charged: pkg.unitAmount - 5000, catalogueTotal: pkg.unitAmount,
    });
  });

  it('no_payment_required (100% promotion code) fulfils', async () => {
    await pendingOrder();
    await deliver(event('checkout.session.completed',
      session({ payment_status: 'no_payment_required', amount_total: 0, payment_intent: null })));
    expect((await order()).status).toBe('fulfilled');
  });
});

describe('invoice.paid and charge.refunded', () => {
  const invoice = (over: Obj = {}): Obj => ({
    id: 'in_test_1', object: 'invoice', status: 'paid', amount_paid: pkg.unitAmount, currency: 'aud',
    customer_email: 'buyer@example.com', metadata: { orderId: ORDER_ID }, livemode: false, ...over,
  });

  it('invoice.paid from invoice_creation stores the invoice id without fulfilling again', async () => {
    await pendingOrder();
    let runs = 0;
    const steps = [{ name: 'email', run: async () => { runs++; } }];
    await deliver(event('checkout.session.completed', session({ invoice: null })), { steps });
    expect((await order()).stripe_invoice_id).toBeNull();

    const res = await deliver(event('invoice.paid', invoice(), 'evt_inv'), { steps });
    expect(res.status).toBe(200);
    const o = await order();
    expect(o.stripe_invoice_id).toBe('in_test_1');
    expect(o.status).toBe('fulfilled');
    expect(runs).toBe(1);
    expect(await licences()).toHaveLength(1);
    expect(logs.at(-1)).toMatchObject({ outcome: 'invoice_recorded', orderId: ORDER_ID });
  });

  it('invoice.paid before checkout.session.completed does not fulfil', async () => {
    await pendingOrder();
    await deliver(event('invoice.paid', invoice(), 'evt_inv'));
    const o = await order();
    expect(o.status).toBe('pending');
    expect(o.stripe_invoice_id).toBe('in_test_1');
    expect(await licences()).toHaveLength(0);
  });

  it('invoice.paid for a non-checkout (C-08) order runs the same fulfilment', async () => {
    await pendingOrder({ sessionId: 'invreq_test_1' });
    const payments = { data: [{ payment: { type: 'payment_intent', payment_intent: 'pi_test_1' } }] };
    const res = await deliver(event('invoice.paid', invoice({ payments }), 'evt_inv'));
    expect(res.status).toBe(200);
    const o = await order();
    expect(o.status).toBe('fulfilled');
    expect(o.customer_email).toBe('buyer@example.com');
    expect(o.stripe_invoice_id).toBe('in_test_1');
    expect(await licences()).toHaveLength(1);
  });

  it('charge.refunded: a full refund marks the order refunded; a partial one does not', async () => {
    await pendingOrder();
    await deliver(event('checkout.session.completed', session()));
    const charge = (over: Obj) => ({
      id: 'ch_test_1', object: 'charge', payment_intent: 'pi_test_1', amount: pkg.unitAmount, ...over,
    });
    await deliver(event('charge.refunded', charge({ amount_refunded: 1000, refunded: false }), 'evt_r1'));
    expect((await order()).status).toBe('fulfilled');
    expect(logs.at(-1)).toMatchObject({ outcome: 'partial_refund' });

    await deliver(event('charge.refunded', charge({ amount_refunded: pkg.unitAmount, refunded: true }), 'evt_r2'));
    expect((await order()).status).toBe('refunded');

    // A late redelivery of a different checkout event cannot un-refund it.
    await deliver(event('checkout.session.async_payment_succeeded', session(), 'evt_late'));
    expect((await order()).status).toBe('refunded');
    expect(await licences()).toHaveLength(1);
  });
});

describe('helpers', () => {
  it('addMonthsUtc clamps to the end of the month', () => {
    expect(addMonthsUtc(new Date('2026-08-31T10:00:00.000Z'), 18).toISOString()).toBe('2028-02-29T10:00:00.000Z');
    expect(addMonthsUtc(new Date('2026-01-15T00:00:00.000Z'), 18).toISOString()).toBe('2027-07-15T00:00:00.000Z');
  });

  it('normaliseLicenceNumber', () => {
    expect(normaliseLicenceNumber(' ep-2026-0001 ')).toBe('EP-2026-0001');
    expect(normaliseLicenceNumber('EP 2026-0001')).toBe('EP-2026-0001');
    expect(normaliseLicenceNumber('my old one')).toBe('my old one');
    expect(normaliseLicenceNumber('   ')).toBeNull();
    expect(normaliseLicenceNumber(undefined)).toBeNull();
  });
});
