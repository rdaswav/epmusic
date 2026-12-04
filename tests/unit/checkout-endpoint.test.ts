import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import type { Catalogue } from '../../src/lib/catalogue';
import type { D1Database } from '../../src/lib/db';
import { getOrderBySession } from '../../src/lib/db';
import { resetDb } from './helpers/d1';
import { handleCheckout, type CheckoutEnv } from '../../src/lib/checkout-handler';

// The generated catalogue.json only exists after a build; tests inject the catalogue.
vi.mock('../../src/lib/catalogue', () => ({ getCatalogue: () => { throw new Error('use deps.catalogue'); } }));

const catalogue = buildCatalogue(resolve(__dirname, '../..')) as Catalogue;
const pkg = Object.values(catalogue.products).find((p) => p.kind === 'package')!;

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
});

let calls: { url: string; auth: string | null; body: URLSearchParams }[] = [];
const mockFetch = (async (url: any, init: any) => {
  calls.push({ url: String(url), auth: new Headers(init.headers).get('authorization'), body: new URLSearchParams(String(init.body)) });
  return new Response(
    JSON.stringify({ id: 'cs_test_mock1', object: 'checkout.session', url: 'https://checkout.stripe.com/c/pay/cs_test_mock1' }),
    { status: 200, headers: { 'content-type': 'application/json', 'request-id': 'req_1' } },
  );
}) as unknown as typeof fetch;

const env = (over: Partial<CheckoutEnv> = {}): CheckoutEnv => ({
  DB: db, STRIPE_SECRET_KEY: 'sk_test_fake', SITE_URL: 'https://example.test', ...over,
});
const run = (req: Request, e = env()) => handleCheckout(req, e, { catalogue, fetch: mockFetch });
const json = (body: unknown) => new Request('https://example.test/api/checkout', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});
const form = (body: Record<string, string>) => new Request('https://example.test/api/checkout', {
  method: 'POST', body: new URLSearchParams(body),
});

beforeEach(() => { calls = []; });

/** The answers every form post carries (C-17). */
const A = { school: 'Test Primary School', contactName: 'Jo Citizen', email: 'jo@school.example', state: 'vic', howHeard: 'google' };

describe('POST /api/checkout', () => {
  it('JSON post returns { url } and writes a pending order', async () => {
    const res = await run(json({ ...A, sku: pkg.sku, performances: 4, price: 1 }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: 'https://checkout.stripe.com/c/pay/cs_test_mock1' });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('/v1/checkout/sessions');
    expect(calls[0].auth).toBe('Bearer sk_test_fake');
    expect(calls[0].body.get('line_items[0][price_data][unit_amount]')).toBe(String(pkg.unitAmount));
    expect(calls[0].body.get('line_items[1][quantity]')).toBe('2');
    expect(calls[0].body.get('line_items[1][price_data][unit_amount]')).toBe('3500');
    expect(calls[0].body.get('success_url')).toBe('https://example.test/thank-you?session_id={CHECKOUT_SESSION_ID}');

    const row = await getOrderBySession(db, 'cs_test_mock1');
    expect(row?.status).toBe('pending');
    expect(row?.id).toBe(calls[0].body.get('metadata[orderId]'));
    expect(row?.amount_total).toBe(pkg.unitAmount + 7000);
    expect(row?.performances).toBe(4);
    expect(JSON.parse(row!.items_json)).toHaveLength(2);
  });

  it('form post gets a 303 to the session URL', async () => {
    const res = await run(form({ ...A, sku: pkg.sku }));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('https://checkout.stripe.com/c/pay/cs_test_mock1');
    expect((await getOrderBySession(db, 'cs_test_mock1'))?.performances).toBe(2);
  });

  it('falls back to the request origin when SITE_URL is unset', async () => {
    await run(json({ ...A, sku: pkg.sku }), env({ SITE_URL: undefined }));
    expect(calls[0].body.get('cancel_url')).toBe(`https://example.test/product-page/${pkg.sku}`);
  });

  it('400 on bad input, nothing sent to Stripe or stored', async () => {
    // A product error is plain text; a field error (C-17) is JSON for a JSON caller.
    for (const [body, type] of [[{ ...A, sku: 'nope' }, 'text/plain'], [{ ...A, sku: pkg.sku, performances: 99 }, 'application/json'], [{}, 'text/plain']] as const) {
      const res = await run(json(body));
      expect(res.status).toBe(400);
      expect(res.headers.get('content-type')).toContain(type);
    }
    expect(calls).toHaveLength(0);
    expect(await getOrderBySession(db, 'cs_test_mock1')).toBeNull();
  });

  it('405 for anything but POST', async () => {
    const res = await run(new Request('https://example.test/api/checkout', { method: 'GET' }));
    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('POST');
  });

  it('500 and no Stripe call for a live key or a missing key', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await run(json({ ...A, sku: pkg.sku }), env({ STRIPE_SECRET_KEY: 'sk_live_fake' }))).status).toBe(500);
    expect((await run(json({ ...A, sku: pkg.sku }), env({ STRIPE_SECRET_KEY: undefined }))).status).toBe(500);
    expect(err).toHaveBeenCalled();
    expect(calls).toHaveLength(0);
    err.mockRestore();
  });
});
