import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import type { Catalogue } from '../../src/lib/catalogue';
import { getOrderById, type D1Database, type OrderRow } from '../../src/lib/db';
import type { FulfilmentStep } from '../../src/lib/fulfilment';
import { handleInvoiceRequest, TURNSTILE_VERIFY_URL, type InvoiceRequestEnv } from '../../src/lib/invoice-request-handler';
import { BANK_TRANSFER_NOTE_DEFAULT, INVOICE_TEXT, MAX_REQUESTS_PER_HOUR } from '../../src/lib/invoice-request';
import { amountPaidOn, handleWebhook, type WebhookEnv } from '../../src/lib/webhook-handler';
import { resetDb } from './helpers/d1';

vi.mock('../../src/lib/catalogue', () => ({ getCatalogue: () => { throw new Error('use deps.catalogue'); } }));

const base = buildCatalogue(resolve(__dirname, '../..')) as Catalogue;
const products = Object.values(base.products);
const pkg = products.find((p) => p.kind === 'package' && p.available)!;
const lic = products.find((p) => p.kind === 'licence')!;
const withSettings = (over: Partial<Omit<Catalogue, 'business'>> & { business?: Partial<Catalogue['business']> } = {}): Catalogue => ({
  ...base, ...over, business: { ...base.business, ...over.business },
}) as Catalogue;

let db: D1Database;
let dispose: () => Promise<void>;
beforeAll(async () => {
  const proxy = await getPlatformProxy<{ DB: any }>({ persist: false });
  db = proxy.env.DB;
  dispose = proxy.dispose;
}, 60000);
afterAll(async () => { await dispose?.(); });

interface Call { method: string; url: string; body: URLSearchParams }
let calls: Call[] = [];
let turnstileOk = true;
let existingCustomer = false;
let failOwnerEmail = false;

const stripeCalls = () => calls.filter((c) => c.url.startsWith('https://api.stripe.com'));
const emails = () => calls.filter((c) => c.url === 'https://api.resend.com/emails')
  .map((c) => JSON.parse(c.body.get('raw') ?? '{}') as { to: string[]; subject: string; html: string; text: string; reply_to?: string });

const mockFetch = (async (url: any, init: any = {}) => {
  const u = String(url);
  const rawBody = typeof init.body === 'string' ? init.body : init.body instanceof URLSearchParams ? init.body.toString() : '';
  const isJson = new Headers(init.headers).get('content-type')?.includes('json');
  const body = isJson ? new URLSearchParams({ raw: rawBody }) : new URLSearchParams(rawBody);
  calls.push({ method: init.method ?? 'GET', url: u, body });
  const j = (o: unknown, status = 200) =>
    new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'request-id': 'req_1' } });
  if (u === TURNSTILE_VERIFY_URL) return j({ success: turnstileOk });
  if (u === 'https://api.resend.com/emails') {
    if (failOwnerEmail && JSON.parse(rawBody).to[0] === 'owner@example.test') return j({ message: 'no' }, 500);
    return j({ id: 'em_1' });
  }
  const path = new URL(u).pathname;
  const m = init.method ?? 'GET';
  if (path === '/v1/customers' && m === 'GET') {
    return j({ object: 'list', data: existingCustomer ? [{ id: 'cus_existing', object: 'customer' }] : [], has_more: false });
  }
  if (path === '/v1/customers') return j({ id: 'cus_new', object: 'customer' });
  if (path === '/v1/invoices' && m === 'POST') return j({ id: 'in_draft_1', object: 'invoice', status: 'draft' });
  if (path === '/v1/invoiceitems') return j({ id: `ii_${calls.length}`, object: 'invoiceitem' });
  if (path.endsWith('/finalize') || path.endsWith('/send')) return j({ id: 'in_draft_1', object: 'invoice' });
  if (path.startsWith('/v1/invoices/') && m === 'DELETE') return j({ id: 'in_draft_1', deleted: true });
  if (path === '/v1/invoice_payments') return j({ object: 'list', data: [], has_more: false });
  return j({ error: { message: `unmocked ${m} ${path}` } }, 500);
}) as unknown as typeof fetch;

const env = (over: Partial<InvoiceRequestEnv> = {}): InvoiceRequestEnv => ({
  DB: db, STRIPE_SECRET_KEY: 'sk_test_fake', TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
  RESEND_API_KEY: 're_test', OWNER_EMAIL: 'owner@example.test', SITE_URL: 'https://example.test', ...over,
});

const good = (over: Record<string, unknown> = {}) => ({
  sku: pkg.sku, performances: 2, school: 'Test Primary School', contactName: 'Pat Teacher', email: 'pat@school.example',
  howHeard: 'google', 'cf-turnstile-response': 'token', ...over,
});
const post = (body: Record<string, unknown>, headers: Record<string, string> = {}) =>
  new Request('https://example.test/api/invoice-request', {
    method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.7', ...headers },
    body: JSON.stringify(body),
  });
const run = (body: Record<string, unknown>, catalogue = base, e = env(), headers: Record<string, string> = {}) =>
  handleInvoiceRequest(post(body, headers), e, { catalogue, fetch: mockFetch });

beforeEach(async () => {
  await resetDb(db);
  calls = []; turnstileOk = true; existingCustomer = false; failOwnerEmail = false;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

const orders = async () => (await db.prepare('SELECT * FROM orders').all<OrderRow>()).results;
const invoiceCreate = () => stripeCalls().find((c) => c.method === 'POST' && new URL(c.url).pathname === '/v1/invoices')!;
const itemCalls = () => stripeCalls().filter((c) => new URL(c.url).pathname === '/v1/invoiceitems');

describe('POST /api/invoice-request', () => {
  it('creates a pending order, a customer, catalogue-priced items and a DRAFT invoice (not sent)', async () => {
    const res = await run(good());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    const [o] = await orders();
    expect(o.status).toBe('pending');
    expect(o.stripe_session_id).toMatch(/^invreq_[0-9a-f-]{36}$/);
    expect(o.customer_email).toBe('pat@school.example');
    expect(o.school_name).toBe('Test Primary School');
    expect(o.amount_total).toBe(pkg.unitAmount);
    expect(o.stripe_invoice_id).toBe('in_draft_1');

    const cust = stripeCalls().find((c) => c.method === 'POST' && new URL(c.url).pathname === '/v1/customers')!;
    expect(cust.body.get('email')).toBe('pat@school.example');
    expect(cust.body.get('name')).toBe('Test Primary School');

    const inv = invoiceCreate().body;
    expect(inv.get('customer')).toBe('cus_new');
    expect(inv.get('collection_method')).toBe('send_invoice');
    expect(inv.get('days_until_due')).toBe('14');
    expect(inv.get('auto_advance')).toBe('false');
    expect(inv.get('metadata[orderId]')).toBe(o.id);
    expect(inv.get('metadata[sku]')).toBe(pkg.sku);
    expect(inv.get('metadata[performances]')).toBe('2');
    // C-19: bank transfer only. No payment method list is sent (it used to force card); the invoice says it is a bank transfer.
    expect([...inv.keys()].some((k) => k.startsWith('payment_settings'))).toBe(false);
    expect(inv.get('metadata[payment]')).toBe('bank');
    expect(inv.get('custom_fields[0][name]')).toBe('School or organisation name');
    expect(inv.get('custom_fields[0][value]')).toBe('Test Primary School');
    expect(inv.get('footer')).toContain('No GST has been charged.');

    const items = itemCalls();
    expect(items).toHaveLength(1);
    expect(items[0].body.get('price_data[unit_amount]')).toBe(String(pkg.unitAmount));
    expect(items[0].body.get('invoice')).toBe('in_draft_1');
    // Never finalised or sent by default.
    expect(stripeCalls().some((c) => /\/(finalize|send)$/.test(c.url))).toBe(false);
  });

  it('reuses an existing Stripe customer, and adds extra performances at the licence price', async () => {
    existingCustomer = true;
    const res = await run(good({ performances: 4 }));
    expect(res.status).toBe(200);
    expect(invoiceCreate().body.get('customer')).toBe('cus_existing');
    expect(stripeCalls().some((c) => c.method === 'POST' && new URL(c.url).pathname === '/v1/customers')).toBe(false);
    const items = itemCalls();
    expect(items).toHaveLength(2);
    expect(items[1].body.get('price_data[unit_amount]')).toBe(String(lic.unitAmount));
    expect(items[1].body.get('quantity')).toBe(String(4 - (base.licence.includedPerformances ?? 2)));
    expect((await orders())[0].amount_total).toBe(pkg.unitAmount + lic.unitAmount * 2);
  });

  it('ignores prices and other fields supplied in the request', async () => {
    const res = await run(good({ price: 1, unitAmount: 1, unit_amount: 1, amount: 1, items: [{ amount: 1 }], days_until_due: 365, collection_method: 'charge_automatically' }));
    expect(res.status).toBe(200);
    const inv = invoiceCreate().body;
    expect(inv.get('days_until_due')).toBe('14');
    expect(inv.get('collection_method')).toBe('send_invoice');
    expect(itemCalls()[0].body.get('price_data[unit_amount]')).toBe(String(pkg.unitAmount));
    expect(itemCalls()[0].body.get('price_data[product_data][name]')).toBe(pkg.name);
    expect((await orders())[0].amount_total).toBe(pkg.unitAmount);
  });

  it('licence sku: quantity and existing licence number are carried', async () => {
    const res = await run(good({ sku: lic.sku, performances: 3, licenceNumber: 'ep-2025-0007' }));
    expect(res.status).toBe(200);
    expect(itemCalls()[0].body.get('quantity')).toBe('3');
    const inv = invoiceCreate().body;
    expect(inv.get('custom_fields[1][name]')).toBe('Existing licence number');
    expect(inv.get('custom_fields[1][value]')).toBe('EP-2025-0007');
    expect((await orders())[0].existing_licence_number).toBe('EP-2025-0007');
  });

  it('bank details are printed on every invoice when set; without them the invoice is still made, with none', async () => {
    const bank = 'Account name EPmusic\nBSB 000-000 Account 12345678';
    const cat = withSettings({ business: { bankDetails: bank, abn: '12 345 678 901' } });
    await run(good(), cat);
    expect(invoiceCreate().body.get('footer')).toBe(`No GST has been charged.\n${bank}`);
    expect([...invoiceCreate().body.entries()].some(([k, v]) => k.endsWith('[name]') && v === 'ABN')).toBe(true);
    const ownerWith = emails().find((e) => e.to[0] === 'owner@example.test')!;
    expect(ownerWith.text).not.toContain('bank details are missing');
    expect(ownerWith.text).toContain('Payment: Bank transfer');

    calls = [];
    const res = await run(good({ email: 'c@school.example' }), withSettings({ business: { bankDetails: '  ', abn: '' } }));
    expect(res.status).toBe(200);
    expect(invoiceCreate().body.get('footer')).toBe('No GST has been charged.');
    expect([...invoiceCreate().body.entries()].some(([k, v]) => k.endsWith('[name]') && v === 'ABN')).toBe(false);
    const ownerWithout = emails().find((e) => e.to[0] === 'owner@example.test')!;
    expect(ownerWithout.text).toContain('The bank details are missing from this invoice.');
    expect(ownerWithout.text).toContain('Site settings > Business details on invoices');
    expect(ownerWithout.text).toContain('The ABN is not set in Site settings either.');
    // The requester is not told about our settings.
    expect(emails().find((e) => e.to[0] === 'c@school.example')!.text).not.toContain('missing');
  });

  it('bank details set but no ABN: the owner email has no missing-details line', async () => {
    await run(good(), withSettings({ business: { bankDetails: 'BSB 1', abn: '' } }));
    expect(emails().find((e) => e.to[0] === 'owner@example.test')!.text).not.toContain('missing');
  });

  it('there is no card or payment choice: a payment value from an older cached page is ignored', async () => {
    const bank = 'BSB 000-000 Account 12345678';
    const res = await run(good({ payment: 'card' }), withSettings({ business: { bankDetails: bank } }));
    expect(res.status).toBe(200);
    expect(invoiceCreate().body.get('footer')).toContain(bank);
    expect(invoiceCreate().body.get('metadata[payment]')).toBe('bank');
    expect([...invoiceCreate().body.keys()].some((k) => k.startsWith('payment_settings'))).toBe(false);
    // A request without any payment field is the normal case.
    expect((await run(good({ email: 'd@school.example' }))).status).toBe(200);
  });

  it('a school quoting its licence number gets a bank-transfer invoice for extra performances at the licence price', async () => {
    const res = await run(good({ sku: lic.sku, performances: 2, licenceNumber: 'ep-2026-0003' }), withSettings({ business: { bankDetails: 'BSB 1' } }));
    expect(res.status).toBe(200);
    expect(itemCalls()[0].body.get('quantity')).toBe('2');
    expect(itemCalls()[0].body.get('price_data[unit_amount]')).toBe(String(lic.unitAmount));
    expect(invoiceCreate().body.get('custom_fields[1][value]')).toBe('EP-2026-0003');
    expect(invoiceCreate().body.get('footer')).toContain('BSB 1');
    expect(emails().find((e) => e.to[0] === 'owner@example.test')!.text).toContain('Existing licence number: EP-2026-0003');
  });

  it('GST registered: description Tax Invoice, no GST footer', async () => {
    await run(good(), withSettings({ business: { gstRegistered: true, abn: '12 345 678 901' } }));
    const inv = invoiceCreate().body;
    expect(inv.get('description')).toBe('Tax Invoice');
    expect(inv.get('footer')).toBeNull();
    expect([...inv.entries()].some(([k, v]) => k.endsWith('[name]') && v === 'ABN')).toBe(true);
  });

  it('settings: daysUntilDue is used', async () => {
    await run(good(), withSettings({ invoiceRequest: { daysUntilDue: 30 } }));
    expect(invoiceCreate().body.get('days_until_due')).toBe('30');
  });

  it('autoSend finalises and sends', async () => {
    const res = await run(good(), withSettings({ invoiceRequest: { autoSend: true } }));
    expect(res.status).toBe(200);
    const paths = stripeCalls().map((c) => new URL(c.url).pathname);
    expect(paths).toContain('/v1/invoices/in_draft_1/finalize');
    expect(paths.indexOf('/v1/invoices/in_draft_1/finalize')).toBeLessThan(paths.indexOf('/v1/invoices/in_draft_1/send'));
    expect(paths).toContain('/v1/invoices/in_draft_1/send');
    expect(emails()[0].text).toContain('sent to them automatically');
  });

  it('sends the owner a notification with a dashboard link, and the requester an acknowledgement', async () => {
    const res = await run(good({ message: 'Please invoice in term 2' }));
    expect(res.status).toBe(200);
    const [owner, ack] = emails();
    expect(owner.to).toEqual(['owner@example.test']);
    expect(owner.reply_to).toBe('pat@school.example');
    expect(owner.subject).toBe(`Invoice request: ${pkg.name} for Test Primary School`);
    expect(owner.text).toContain('https://dashboard.stripe.com/test/invoices/in_draft_1');
    expect(owner.text).toContain('Please invoice in term 2');
    expect(owner.text).toContain('Pat Teacher');
    expect(ack.to).toEqual(['pat@school.example']);
    expect(ack.subject).toBe(`We have your invoice request: ${pkg.name}`);
    expect(ack.text).toContain('Test Primary School');
  });

  it('settings wording overrides the default acknowledgement', async () => {
    await run(good(), withSettings({ invoiceRequest: { ackSubject: 'Got it: {product}', ackBody: 'Hello {school}.' } }));
    const ack = emails()[1];
    expect(ack.subject).toBe(`Got it: ${pkg.name}`);
    expect(ack.text).toContain('Hello Test Primary School.');
  });

  it('a form post gets 303 to /request-invoice?sent=1', async () => {
    const req = new Request('https://example.test/api/invoice-request', {
      method: 'POST', body: new URLSearchParams(good() as unknown as Record<string, string>),
    });
    const res = await handleInvoiceRequest(req, env(), { catalogue: base, fetch: mockFetch });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/request-invoice?sent=1');
  });

  it('Turnstile failure: 400 and no Stripe calls, no order', async () => {
    turnstileOk = false;
    const res = await run(good());
    expect(res.status).toBe(400);
    expect(stripeCalls()).toHaveLength(0);
    expect(emails()).toHaveLength(0);
    expect(await orders()).toHaveLength(0);
    const ts = calls.find((c) => c.url === TURNSTILE_VERIFY_URL)!;
    expect(ts.body.get('secret')).toBe('1x0000000000000000000000000000000AA');
    expect(ts.body.get('response')).toBe('token');
    expect(ts.body.get('remoteip')).toBe('203.0.113.7');
  });

  it('missing Turnstile token: 400 without calling Turnstile', async () => {
    const { 'cf-turnstile-response': _t, ...noToken } = good();
    const res = await run(noToken);
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('missing Turnstile secret or live key: 500, nothing called', async () => {
    expect((await run(good(), base, env({ TURNSTILE_SECRET_KEY: undefined }))).status).toBe(500);
    expect((await run(good(), base, env({ STRIPE_SECRET_KEY: 'sk_live_x' }))).status).toBe(500);
    expect(calls).toHaveLength(0);
  });

  it.each([
    ['bad email', { email: 'nope' }],
    ['no school', { school: '  ' }],
    ['unknown sku', { sku: 'nope' }],
    ['too many performances', { performances: 9999 }],
    ['bad licence number', { sku: lic.sku, licenceNumber: 'abc' }],
  ])('validation: %s gives 400 and no Stripe call', async (_n, over) => {
    const res = await run(good(over));
    expect(res.status).toBe(400);
    expect(stripeCalls()).toHaveLength(0);
  });

  it('rate limit: the next request from the same email or IP in the hour gets 429', async () => {
    for (let i = 0; i < MAX_REQUESTS_PER_HOUR; i++) {
      expect((await run(good({ email: 'same@school.example' }), base, env(), { 'cf-connecting-ip': `198.51.100.${i}` })).status).toBe(200);
    }
    calls = [];
    const byEmail = await run(good({ email: 'same@school.example' }), base, env(), { 'cf-connecting-ip': '198.51.100.99' });
    expect(byEmail.status).toBe(429);
    expect(stripeCalls()).toHaveLength(0);

    await resetDb(db);
    for (let i = 0; i < MAX_REQUESTS_PER_HOUR; i++) {
      expect((await run(good({ email: `u${i}@school.example` }))).status).toBe(200);
    }
    expect((await run(good({ email: 'other@school.example' }))).status).toBe(429);
    // A different IP and email is still fine.
    expect((await run(good({ email: 'fresh@school.example' }), base, env(), { 'cf-connecting-ip': '192.0.2.1' })).status).toBe(200);
  });

  it('the rate-limit table stores hashes, not the email or IP', async () => {
    await run(good());
    const rows = (await db.prepare('SELECT * FROM invoice_requests').all<Record<string, string>>()).results;
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain('pat@school.example');
    expect(JSON.stringify(rows)).not.toContain('203.0.113.7');
  });

  it('owner email failure: 500, order marked failed and the draft deleted', async () => {
    failOwnerEmail = true;
    const res = await run(good());
    expect(res.status).toBe(500);
    expect((await orders())[0].status).toBe('failed');
    expect(stripeCalls().some((c) => c.method === 'DELETE')).toBe(true);
  });

  it('only POST is accepted', async () => {
    const res = await handleInvoiceRequest(new Request('https://example.test/api/invoice-request'), env(), { catalogue: base, fetch: mockFetch });
    expect(res.status).toBe(405);
  });
});

describe('wording defaults', () => {
  it('has a default for every settings field the form uses', () => {
    for (const v of Object.values(INVOICE_TEXT)) expect(v.length).toBeGreaterThan(0);
  });

  it('C-19: the page is for bank transfer only (Elisa\'s phrase) and the card wording is gone', () => {
    expect(INVOICE_TEXT.heading).toBe("Request an invoice if you'd like to pay by bank transfer");
    expect(INVOICE_TEXT.intro).toBe('Tell us what you need and we will email you an invoice to pay by bank transfer.');
    expect(INVOICE_TEXT.licenceNote).toContain('licence number');
    expect(Object.keys(INVOICE_TEXT).filter((k) => /^payment/.test(k))).toEqual([]);
    expect(JSON.stringify(INVOICE_TEXT)).not.toMatch(/card/i);
    expect(BANK_TRANSFER_NOTE_DEFAULT).toBe('Prefer to pay by bank transfer?');
  });

  it('the editor fields match the defaults, and the old payment choice fields are only kept as unused', () => {
    const src = readFileSync(resolve(__dirname, '../../tina/collections/settings.ts'), 'utf8');
    const block = src.slice(src.indexOf("name: 'invoiceRequest'"), src.indexOf("name: 'checkoutForm'"));
    for (const k of Object.keys(INVOICE_TEXT)) {
      if (k === 'ownerSubject') continue; // not in the editor (old behaviour)
      expect(block, k).toContain(`'${k}'`);
    }
    // CLAUDE.md: removing an editor field is material, so the three old payment labels stay in the schema, marked unused.
    for (const k of ['paymentLabel', 'paymentCardLabel', 'paymentBankLabel']) {
      expect(block, k).toContain(`'${k}'`);
      expect(Object.keys(INVOICE_TEXT)).not.toContain(k);
    }
    expect(block).toContain('(no longer used)');
  });
});

// ------------------------------------------------------------ webhook side

const SECRET = 'whsec_test_fake_secret';
const stripe = new Stripe('sk_test_fake');
const wenv = (): WebhookEnv => ({ DB: db, STRIPE_SECRET_KEY: 'sk_test_fake', STRIPE_WEBHOOK_SECRET: SECRET });

function deliver(type: string, object: Record<string, unknown>, id: string, steps: FulfilmentStep[]) {
  const payload = JSON.stringify({
    id, object: 'event', api_version: '2026-11-18.endive', created: Math.floor(Date.now() / 1000), livemode: false,
    pending_webhooks: 1, request: { id: null, idempotency_key: null }, type, data: { object },
  });
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
  return handleWebhook(
    new Request('https://example.test/api/webhook', { method: 'POST', headers: { 'stripe-signature': header }, body: payload }),
    wenv(), { catalogue: base, steps, fetch: mockFetch },
  );
}

const paidInvoice = (orderId: string, over: Record<string, unknown> = {}) => ({
  id: 'in_draft_1', object: 'invoice', status: 'paid', amount_paid: pkg.unitAmount, currency: 'aud',
  customer_email: 'pat@school.example', metadata: { orderId, performances: '2' },
  custom_fields: [{ name: 'School or organisation name', value: ' Test Primary School ' }],
  payments: { object: 'list', data: [{ payment: { type: 'payment_intent', payment_intent: 'pi_inv_1' } }] },
  livemode: false, ...over,
});

describe('invoice.paid / voided for an invoice-request order', () => {
  let ran = 0;
  const steps: FulfilmentStep[] = [{ name: 'count', run: async () => { ran++; } }];
  beforeEach(() => { ran = 0; });

  const request = async () => {
    await run(good());
    return (await orders())[0];
  };

  it('fulfils once, issues a licence, records the payment intent; a replay and a second event are idempotent', async () => {
    const o = await request();
    calls = [];
    expect((await deliver('invoice.paid', paidInvoice(o.id), 'evt_inv_1', steps)).status).toBe(200);
    const done = (await getOrderById(db, o.id))!;
    expect(done.status).toBe('fulfilled');
    expect(done.licence_number).toMatch(/^EP-\d{4}-0001$/);
    expect(done.stripe_payment_intent_id).toBe('pi_inv_1');
    expect(done.stripe_invoice_id).toBe('in_draft_1');
    expect(done.school_name).toBe('Test Primary School');
    expect(ran).toBe(1);
    // payments were on the event: no Stripe lookup needed
    expect(calls).toHaveLength(0);

    // Same event again, and a different event for the same invoice (e.g. out of band after card).
    expect((await deliver('invoice.paid', paidInvoice(o.id), 'evt_inv_1', steps)).status).toBe(200);
    expect((await deliver('invoice.paid', paidInvoice(o.id), 'evt_inv_2', steps)).status).toBe(200);
    expect(ran).toBe(1);
    const lics = (await db.prepare('SELECT * FROM licences').all()).results;
    expect(lics).toHaveLength(1);
  });

  it('bank transfer marked paid out of band: fulfils with no payment intent', async () => {
    const o = await request();
    const oob = paidInvoice(o.id, { payments: { object: 'list', data: [{ payment: { type: 'payment_record', payment_record: 'pr_1' } }] } });
    expect((await deliver('invoice.paid', oob, 'evt_oob', steps)).status).toBe(200);
    const done = (await getOrderById(db, o.id))!;
    expect(done.status).toBe('fulfilled');
    expect(done.stripe_payment_intent_id).toBeNull();
    expect(ran).toBe(1);
  });

  describe('Mark as paid in the Dashboard (C-19: the bank-transfer path)', () => {
    // Out of band: Stripe made no charge, so there is no payment intent and, depending on the API version,
    // `amount_paid` is 0 with the money in `amount_paid_off_stripe`, or only `total` is set.
    const outOfBand = (orderId: string, over: Record<string, unknown> = {}) => paidInvoice(orderId, {
      amount_paid: 0, amount_paid_off_stripe: pkg.unitAmount, total: pkg.unitAmount,
      payments: { object: 'list', data: [{ payment: { type: 'payment_record', payment_record: 'pr_1' } }] }, ...over,
    });

    it.each([
      ['money in amount_paid_off_stripe', {}, pkg.unitAmount],
      ['only the invoice total', { amount_paid_off_stripe: undefined }, pkg.unitAmount],
      ['amount_paid already holds it (card, or newer API)', { amount_paid: pkg.unitAmount, amount_paid_off_stripe: undefined }, pkg.unitAmount],
    ])('fulfils the order and records the full amount: %s', async (_n, over, expected) => {
      const o = await request();
      calls = [];
      expect((await deliver('invoice.paid', outOfBand(o.id, over), 'evt_oob_amt', steps)).status).toBe(200);
      const done = (await getOrderById(db, o.id))!;
      expect(done.status).toBe('fulfilled');
      expect(done.amount_total).toBe(expected);
      expect(done.stripe_payment_intent_id).toBeNull();
      expect(done.licence_number).toMatch(/^EP-\d{4}-0001$/);
      expect(done.school_name).toBe('Test Primary School');
      expect(ran).toBe(1);
      // No payment intent to look up and nothing sent to Stripe.
      expect(calls.filter((c) => c.url.includes('/v1/invoice_payments') || c.url.includes('/v1/payment_intents'))).toHaveLength(0);
    });

    it('an invoice that shows no amount at all keeps the amount stored with the request', () => {
      expect(amountPaidOn({ status: 'paid', amount_paid: 0, total: 0 } as Stripe.Invoice)).toBeNull();
      expect(amountPaidOn({ status: 'open', amount_paid: 0, total: 5000 } as Stripe.Invoice)).toBeNull();
      expect(amountPaidOn({ status: 'paid', amount_paid: 0, amount_paid_off_stripe: 7000, total: 7000 } as Stripe.Invoice)).toBe(7000);
    });

    it('a replayed or repeated out-of-band event does not fulfil twice', async () => {
      const o = await request();
      await deliver('invoice.paid', outOfBand(o.id), 'evt_oob_a', steps);
      await deliver('invoice.paid', outOfBand(o.id), 'evt_oob_a', steps);
      await deliver('invoice.paid', outOfBand(o.id), 'evt_oob_b', steps);
      expect(ran).toBe(1);
      expect((await db.prepare('SELECT * FROM licences').all()).results).toHaveLength(1);
    });
  });

  it('looks the payment up when the event has no payments list', async () => {
    const o = await request();
    const { payments: _p, ...noPayments } = paidInvoice(o.id);
    await deliver('invoice.paid', noPayments, 'evt_lookup', steps);
    expect(calls.some((c) => c.url.includes('/v1/invoice_payments'))).toBe(true);
    expect((await getOrderById(db, o.id))!.status).toBe('fulfilled');
  });

  it.each(['invoice.voided', 'invoice.marked_uncollectible'])('%s sets the order to failed', async (type) => {
    const o = await request();
    expect((await deliver(type, paidInvoice(o.id, { status: 'void' }), 'evt_void', steps)).status).toBe(200);
    expect((await getOrderById(db, o.id))!.status).toBe('failed');
    expect(ran).toBe(0);
  });

  it('a paid invoice can still fulfil an order that was voided earlier', async () => {
    const o = await request();
    await deliver('invoice.voided', paidInvoice(o.id), 'evt_v', steps);
    await deliver('invoice.paid', paidInvoice(o.id), 'evt_p', steps);
    expect((await getOrderById(db, o.id))!.status).toBe('fulfilled');
  });

  it('a Checkout invoice (cs_ order) is unchanged: id recorded, not fulfilled, not failed by void', async () => {
    await db.prepare(
      `INSERT INTO orders (id, stripe_session_id, status, customer_email, school_name, performances, items_json, amount_total, currency, created_at, updated_at)
       VALUES ('ord_cs', 'cs_test_9', 'pending', '', '', 2, ?, ?, 'aud', 'x', 'x')`,
    ).bind(JSON.stringify([{ sku: pkg.sku, quantity: 1, unitAmount: pkg.unitAmount }]), pkg.unitAmount).run();
    await deliver('invoice.paid', paidInvoice('ord_cs', { id: 'in_cs_1' }), 'evt_cs1', steps);
    let o = (await getOrderById(db, 'ord_cs'))!;
    expect(o.status).toBe('pending');
    expect(o.stripe_invoice_id).toBe('in_cs_1');
    expect(ran).toBe(0);
    await deliver('invoice.voided', paidInvoice('ord_cs', { id: 'in_cs_1' }), 'evt_cs2', steps);
    o = (await getOrderById(db, 'ord_cs'))!;
    expect(o.status).toBe('pending');
  });
});

// ------------------------------------------------------------------ C-17: the same questions as the buy page

describe('POST /api/invoice-request: how they heard, dates and venue (C-17)', () => {
  const choreo = products.find((p) => p.kind === 'choreography')!;

  it('requires "how did you hear about us" and refuses an option that is not in the list', async () => {
    for (const howHeard of [undefined, '', 'bing', 'GOOGLE', ['google']]) {
      const res = await run(good({ howHeard }));
      expect(res.status).toBe(400);
      expect(await res.text()).toBe('Please choose how you heard about us.');
    }
    const other = await run(good({ howHeard: 'other', howHeardOther: ' ' }));
    expect(other.status).toBe(400);
    expect(await other.text()).toBe('Please tell us how you heard about us.');
    expect(await orders()).toHaveLength(0);
    expect(stripeCalls()).toHaveLength(0);
  });

  it('stores the answers on the order and in the invoice metadata, and tells the owner', async () => {
    const res = await run(good({ howHeard: 'other', howHeardOther: 'A friend', performanceDates: '3 June', performanceVenue: 'The hall' }));
    expect(res.status).toBe(200);
    const [o] = await orders();
    expect(o).toMatchObject({
      contact_name: 'Pat Teacher', how_heard: 'other', how_heard_other: 'A friend',
      performance_dates: '3 June', performance_venue: 'The hall', performance_details: 'Dates: 3 June. Venue: The hall',
    });
    const md = invoiceCreate().body;
    expect(md.get('metadata[howHeard]')).toBe('other');
    expect(md.get('metadata[performanceVenue]')).toBe('The hall');
    const owner = emails().find((e) => e.to[0] === 'owner@example.test')!;
    expect(owner.text).toContain('How they heard about us: Other: A friend');
    expect(owner.text).toContain('Performance dates: 3 June');
    expect(owner.text).toContain('Performance venue: The hall');
  });

  it('dates and venue are optional', async () => {
    expect((await run(good())).status).toBe(200);
    const [o] = await orders();
    expect([o.how_heard, o.performance_dates, o.performance_venue, o.performance_details]).toEqual(['google', null, null, null]);
    const owner = emails().find((e) => e.to[0] === 'owner@example.test')!;
    expect(owner.text).not.toContain('Performance dates');
  });

  it('dates and venue are dropped for a product they do not apply to', async () => {
    const res = await run(good({ sku: choreo.sku, performanceDates: '3 June', performanceVenue: 'The hall' }));
    expect(res.status).toBe(200);
    const [o] = await orders();
    expect([o.performance_dates, o.performance_venue, o.performance_details]).toEqual([null, null, null]);
  });

  it('a page cached before C-17 that posts one datesAndVenue answer is still kept (combined text only)', async () => {
    const c = withSettings({ licence: { ...base.licence, datesAndVenue: true } });
    expect((await run(good({ datesAndVenue: '3 June at the hall' }), c)).status).toBe(200);
    const [o] = await orders();
    expect([o.performance_dates, o.performance_venue, o.performance_details]).toEqual([null, null, '3 June at the hall']);
  });

  it('too long or with control characters is refused', async () => {
    expect((await run(good({ performanceVenue: 'x'.repeat(201) }))).status).toBe(400);
    expect((await run(good({ performanceDates: 'a\u0000b' }))).status).toBe(400);
    expect(await orders()).toHaveLength(0);
  });
});
