// C-17: the questions asked on the buy page. Endpoint behaviour with a mocked Stripe and a local D1.
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import type { Catalogue } from '../../src/lib/catalogue';
import type { D1Database } from '../../src/lib/db';
import { getOrderBySession } from '../../src/lib/db';
import { resetDb } from './helpers/d1';
import { handleCheckout, type CheckoutEnv } from '../../src/lib/checkout-handler';

vi.mock('../../src/lib/catalogue', () => ({ getCatalogue: () => { throw new Error('use deps.catalogue'); } }));

const catalogue = buildCatalogue(resolve(__dirname, '../..')) as Catalogue;
const all = Object.values(catalogue.products);
const pkg = all.find((p) => p.kind === 'package')!;
const choreo = all.find((p) => p.kind === 'choreography')!;
const perusal = all.find((p) => p.kind === 'perusal')!;
const licence = all.find((p) => p.kind === 'licence')!;

let db: D1Database;
let dispose: () => Promise<void>;
beforeAll(async () => {
  const proxy = await getPlatformProxy<{ DB: any }>({ persist: false });
  db = proxy.env.DB;
  dispose = proxy.dispose;
}, 60000);
afterAll(async () => { await dispose?.(); });
beforeEach(async () => { await resetDb(db); calls = []; });

let calls: { url: string; body: URLSearchParams }[] = [];
const mockFetch = (async (url: any, init: any) => {
  calls.push({ url: String(url), body: new URLSearchParams(String(init.body)) });
  return new Response(
    JSON.stringify({ id: 'cs_test_mock1', object: 'checkout.session', url: 'https://checkout.stripe.com/c/pay/cs_test_mock1' }),
    { status: 200, headers: { 'content-type': 'application/json', 'request-id': 'req_1' } },
  );
}) as unknown as typeof fetch;
const env = (): CheckoutEnv => ({ DB: db, STRIPE_SECRET_KEY: 'sk_test_fake', SITE_URL: 'https://example.test' });
const run = (req: Request) => handleCheckout(req, env(), { catalogue, fetch: mockFetch });
const json = (body: unknown) => new Request('https://example.test/api/checkout', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});
const form = (body: Record<string, string>) => new Request('https://example.test/api/checkout', { method: 'POST', body: new URLSearchParams(body) });

const A = { school: 'Test Primary School', contactName: 'Jo Citizen', email: 'jo@school.example', state: 'vic', howHeard: 'google' };
const full = {
  ...A, contactName: 'Pat Smith', email: 'Pat.Smith@School.example', school: 'St Test Primary',
  state: 'nsw', howHeard: 'other', howHeardOther: 'A friend at a conference', performanceDates: '12 and 13 June', performanceVenue: 'School hall',
};

describe('POST /api/checkout: the questions on the buy page', () => {
  it('a package with every answer: contact email to Stripe, answers in metadata, no custom fields, answers on the order', async () => {
    const res = await run(json({ ...full, sku: pkg.sku, performances: 3 }));
    expect(res.status).toBe(200);
    const b = calls[0].body;
    expect(b.get('customer_email')).toBe('pat.smith@school.example');
    expect([...b.keys()].some((k) => k.startsWith('custom_fields'))).toBe(false);
    expect(b.get('metadata[school]')).toBe('St Test Primary');
    expect(b.get('metadata[contactName]')).toBe('Pat Smith');
    expect(b.get('metadata[howHeard]')).toBe('other');
    expect(b.get('metadata[howHeardOther]')).toBe('A friend at a conference');
    expect(b.get('metadata[performanceDates]')).toBe('12 and 13 June');
    expect(b.get('metadata[performanceVenue]')).toBe('School hall');
    const row = (await getOrderBySession(db, 'cs_test_mock1'))!;
    expect(row).toMatchObject({
      customer_email: 'pat.smith@school.example', school_name: 'St Test Primary', contact_name: 'Pat Smith', how_heard: 'other',
      how_heard_other: 'A friend at a conference', performance_dates: '12 and 13 June', performance_venue: 'School hall',
      performance_details: 'Dates: 12 and 13 June. Venue: School hall', performances: 3,
    });
  });

  it('a package without dates and venue: both stay empty and nothing is written for them', async () => {
    const res = await run(json({ ...A, sku: pkg.sku, performanceDates: '   ', performanceVenue: '' }));
    expect(res.status).toBe(200);
    expect(calls[0].body.has('metadata[performanceDates]')).toBe(false);
    expect(calls[0].body.has('metadata[performanceVenue]')).toBe(false);
    const row = (await getOrderBySession(db, 'cs_test_mock1'))!;
    expect([row.performance_dates, row.performance_venue, row.performance_details]).toEqual([null, null, null]);
  });

  it('only a venue: stored, and the combined text says so', async () => {
    await run(json({ ...A, sku: pkg.sku, performanceVenue: 'Town hall' }));
    const row = (await getOrderBySession(db, 'cs_test_mock1'))!;
    expect([row.performance_dates, row.performance_venue, row.performance_details]).toEqual([null, 'Town hall', 'Venue: Town hall']);
  });

  it('a choreography product asks the reduced set: dates, venue and a stray "other" text of a hand-made post are dropped', async () => {
    const res = await run(json({ ...full, state: 'vic', howHeard: 'google', sku: choreo.sku, performances: 5 }));
    expect(res.status).toBe(200);
    const b = calls[0].body;
    expect(b.get('customer_email')).toBe('pat.smith@school.example');
    expect(b.get('metadata[howHeard]')).toBe('google');
    for (const k of ['performanceDates', 'performanceVenue', 'howHeardOther']) expect(b.has(`metadata[${k}]`)).toBe(false);
    expect(b.get('metadata[performances]')).toBe('1');
    const row = (await getOrderBySession(db, 'cs_test_mock1'))!;
    expect([row.performance_dates, row.performance_venue, row.performance_details, row.how_heard_other]).toEqual([null, null, null, null]);
  });

  it('a perusal purchase asks the reduced set too', async () => {
    const musical = perusal.perusalScripts![0].musical;
    expect((await run(json({ ...full, howHeard: 'email', sku: perusal.sku, musical }))).status).toBe(200);
    const b = calls[0].body;
    expect(b.get('metadata[howHeard]')).toBe('email');
    expect(b.has('metadata[performanceDates]')).toBe(false);
    expect(b.get('metadata[perusalMusical]')).toBe(musical);
  });

  it('the licence product keeps its optional existing-number field and also asks dates and venue', async () => {
    await run(json({ ...full, sku: licence.sku }));
    const b = calls[0].body;
    expect(b.get('custom_fields[0][key]')).toBe('licencenumber');
    expect(b.has('custom_fields[1][key]')).toBe(false);
    expect(b.get('metadata[performanceDates]')).toBe('12 and 13 June');
  });

  it('a tampered howHeard is refused before Stripe is called', async () => {
    for (const howHeard of ['bing', 'GOOGLE', 'constructor', '__proto__', '', ' ', ['google'], 7]) {
      const res = await run(json({ ...A, sku: pkg.sku, howHeard }));
      expect(res.status).toBe(400);
      expect(Object.keys((await res.json()).errors)).toEqual(['howHeard']);
    }
    expect(calls).toHaveLength(0);
    expect(await getOrderBySession(db, 'cs_test_mock1')).toBeNull();
  });

  it('missing required fields: 400 with a message per field (JSON), Stripe never called, nothing stored', async () => {
    const res = await run(json({ sku: pkg.sku }));
    expect(res.status).toBe(400);
    expect(res.headers.get('content-type')).toContain('application/json');
    const body = await res.json();
    expect(Object.keys(body.errors)).toEqual(['school', 'contactName', 'email', 'state', 'howHeard']);
    expect(body.errors.school).toBe('Please enter the school or organisation name.');
    expect(calls).toHaveLength(0);
    expect(await getOrderBySession(db, 'cs_test_mock1')).toBeNull();
  });

  it('JSON back for a script that asks for it, plain lines for a plain form post, { url } on success', async () => {
    const asScript = await run(new Request('https://example.test/api/checkout', {
      method: 'POST', headers: { accept: 'application/json' }, body: new URLSearchParams({ sku: pkg.sku, school: '' }),
    }));
    expect(asScript.status).toBe(400);
    expect((await asScript.json()).errors.school).toBeTruthy();
    const plain = await run(form({ sku: pkg.sku }));
    expect(plain.status).toBe(400);
    expect(plain.headers.get('content-type')).toContain('text/plain');
    expect((await plain.text()).split('\n')).toHaveLength(5);
    expect(calls).toHaveLength(0);
    const ok = await run(new Request('https://example.test/api/checkout', {
      method: 'POST', headers: { accept: 'application/json' }, body: new URLSearchParams({ ...A, sku: pkg.sku }),
    }));
    expect(await ok.json()).toEqual({ url: 'https://checkout.stripe.com/c/pay/cs_test_mock1' });
    // A plain form post still gets the redirect.
    calls = [];
    expect((await run(form({ ...A, sku: pkg.sku }))).status).toBe(303);
  });

  it('"other" needs its text; the text is ignored for any other option', async () => {
    const none = await run(json({ ...A, sku: pkg.sku, howHeard: 'other', howHeardOther: '  ' }));
    expect(none.status).toBe(400);
    expect(Object.keys((await none.json()).errors)).toEqual(['howHeardOther']);
    await run(json({ ...A, sku: pkg.sku, howHeard: 'school', howHeardOther: 'ignored' }));
    expect(calls[0].body.has('metadata[howHeardOther]')).toBe(false);
  });

  it('a perusal without a musical reports the musical first, with the other wrong fields', async () => {
    const res = await run(json({ sku: perusal.sku }));
    expect(Object.keys((await res.json()).errors)).toEqual(['musical', 'school', 'contactName', 'email', 'state', 'howHeard']);
  });

  it('prices still come from the catalogue only', async () => {
    await run(json({ ...A, sku: pkg.sku, unit_amount: 1, amount_total: 1, price: 1 }));
    expect(calls[0].body.get('line_items[0][price_data][unit_amount]')).toBe(String(pkg.unitAmount));
  });

  it('an old cached page (sku and performances only) is refused with the field messages, not sent to Stripe', async () => {
    const res = await run(form({ sku: pkg.sku, performances: '3' }));
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);
  });
});
