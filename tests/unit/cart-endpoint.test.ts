// C-20: POST /api/checkout with a cart: the session sent to Stripe, the pending order, and field errors with codes.
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import type { Catalogue } from '../../src/lib/catalogue';
import { getOrderBySession, type D1Database } from '../../src/lib/db';
import { handleCheckout, type CheckoutEnv } from '../../src/lib/checkout-handler';
import { resetDb } from './helpers/d1';

vi.mock('../../src/lib/catalogue', () => ({ getCatalogue: () => { throw new Error('use deps.catalogue'); } }));

const catalogue = buildCatalogue(resolve(__dirname, '../..')) as Catalogue;
const all = Object.values(catalogue.products);
const prize = all.find((p) => p.kind === 'package' && p.musical === 'the-prize')!;
const talent = all.find((p) => p.kind === 'package' && p.musical === 'the-talent-show')!;
const perusal = all.find((p) => p.kind === 'perusal')!;

let db: D1Database;
let dispose: () => Promise<void>;
beforeAll(async () => {
  const proxy = await getPlatformProxy<{ DB: any }>({ persist: false });
  db = proxy.env.DB;
  dispose = proxy.dispose;
}, 60000);
afterAll(async () => { await dispose?.(); });

let calls: URLSearchParams[] = [];
const mockFetch = (async (_url: any, init: any) => {
  calls.push(new URLSearchParams(String(init.body)));
  return new Response(JSON.stringify({ id: 'cs_test_cart1', object: 'checkout.session', url: 'https://checkout.stripe.com/c/pay/cs_test_cart1' }),
    { status: 200, headers: { 'content-type': 'application/json', 'request-id': 'req_1' } });
}) as unknown as typeof fetch;
beforeEach(async () => { await resetDb(db); calls = []; });

const env = (): CheckoutEnv => ({ DB: db, STRIPE_SECRET_KEY: 'sk_test_fake', SITE_URL: 'https://example.test' });
const run = (req: Request) => handleCheckout(req, env(), { catalogue, fetch: mockFetch });
const json = (body: unknown) => new Request('https://example.test/api/checkout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const A = { school: 'Test Primary School', contactName: 'Jo Citizen', email: 'jo@school.example', state: 'vic', howHeard: 'google' };

describe('POST /api/checkout with items', () => {
  it('creates one session from the catalogue and a pending order holding every line', async () => {
    const res = await run(json({ ...A, items: [{ sku: prize.sku, performances: 5 }, { sku: perusal.sku, musical: 'whenigrowup' }] }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: 'https://checkout.stripe.com/c/pay/cs_test_cart1' });
    expect(calls).toHaveLength(1);
    const b = calls[0];
    expect(b.get('line_items[0][price_data][unit_amount]')).toBe(String(prize.unitAmount));
    expect(b.get('line_items[1][quantity]')).toBe('3');
    expect(b.get('line_items[1][price_data][product_data][description]')).toBe('The Prize');
    expect(b.get('line_items[2][price_data][product_data][description]')).toBe('When I Grow Up');
    expect(b.get('metadata[items]')).toBe('2');
    expect(b.get('metadata[item_1]')).toBe(`${prize.sku}|5|`);
    expect(b.get('cancel_url')).toBe('https://example.test/shopprimaryschoolmusicals/');
    expect(b.get('customer_email')).toBe('jo@school.example');
    const o = await getOrderBySession(db, 'cs_test_cart1');
    expect(o).toMatchObject({ status: 'pending', performances: 5, perusal_musical: 'whenigrowup', amount_total: prize.unitAmount + 3 * 3500 + perusal.unitAmount });
    expect(JSON.parse(o!.items_json)).toHaveLength(3);
  });

  it('refuses a tampered cart with field errors and codes, before Stripe is called', async () => {
    const res = await run(json({ ...A, items: [{ sku: talent.sku, performances: 9 }, { sku: perusal.sku, musical: 'the-talent-show' }, { sku: 'nope' }] }));
    expect(res.status).toBe(400);
    const j = await res.json() as any;
    expect(j.codes).toEqual({ 'items.0.performances': 'performances', 'items.2': 'not_available' });
    expect(Object.keys(j.errors)).toEqual(['items.0.performances', 'items.2']);
    expect(j.error).toContain('Performances cannot be more than 6.');
    expect(calls).toHaveLength(0);
    const per = await (await run(json({ ...A, items: [{ sku: talent.sku }, { sku: perusal.sku, musical: 'the-talent-show' }] }))).json() as any;
    expect(per.codes).toEqual({ 'items.1': 'perusal_with_package' });
    expect(calls).toHaveLength(0);
  });

  it('a form post without JavaScript gets the messages as plain text, one per line', async () => {
    const res = await run(new Request('https://example.test/api/checkout', { method: 'POST', body: new URLSearchParams({ ...A, items: '[]' }) }));
    expect(res.status).toBe(400);
    expect(res.headers.get('content-type')).toContain('text/plain');
    expect(await res.text()).toBe('Your cart is empty.');
  });

  it('the single-product request is untouched: no codes in its field errors', async () => {
    const j = await (await run(json({ ...A, sku: prize.sku, performances: 9 }))).json() as any;
    expect(j).toEqual({ error: 'Performances cannot be more than 6.', errors: { performances: 'Performances cannot be more than 6.' } });
  });
});
