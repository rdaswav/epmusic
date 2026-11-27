import { resolve } from 'node:path';
import Stripe from 'stripe';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import type { Catalogue } from '../../src/lib/catalogue';
import { createPendingOrder, getPromoCredit, type D1Database, type LicenceRow, type OrderRow } from '../../src/lib/db';
import { EMAIL_TEXT, renderBuyerEmail } from '../../src/lib/email';
import { fulfilOrder, type FulfilmentContext } from '../../src/lib/fulfilment';
import { fulfilmentSteps } from '../../src/lib/fulfilment-steps';
import {
  CODE_ALPHABET, checkAmendedLicence, normaliseSchool, perusalCodeFor, perusalCreditStep, trackRedemption,
} from '../../src/lib/perusal';
import { handleWebhook } from '../../src/lib/webhook-handler';
import { pdfText } from './helpers/pdf-text';
import { LICENCE_TEXT } from '../../src/lib/licence-pdf';
import { resetDb } from './helpers/d1';

vi.mock('../../src/lib/catalogue', () => ({ getCatalogue: () => { throw new Error('use deps.catalogue'); } }));

const catalogue = buildCatalogue(resolve(__dirname, '../..')) as Catalogue;
const products = Object.values(catalogue.products);
const perusal = products.find((p) => p.kind === 'perusal')!;
const lic = products.find((p) => p.kind === 'licence')!;
const pkg = products.find((p) => p.kind === 'package' && p.sku.includes('prize'))!;
const cheapest = Math.min(...products.filter((p) => p.kind === 'package' && p.available).map((p) => p.unitAmount));
const NOW = new Date('2026-11-23T01:02:03.000Z');

let db: D1Database;
let r2: any;
let dispose: () => Promise<void>;
beforeAll(async () => {
  const proxy = await getPlatformProxy<{ DB: any; DELIVERABLES: any }>({ persist: false });
  db = proxy.env.DB;
  r2 = proxy.env.DELIVERABLES;
  dispose = proxy.dispose;
}, 60000);
afterAll(async () => { await dispose?.(); });

// ------------------------------------------------- mocked Resend and Stripe

let emails: { headers: Record<string, string>; body: any }[] = [];
const resendFetch = (async (_url: unknown, init: RequestInit) => {
  emails.push({ headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
  return new Response(JSON.stringify({ id: 'em_1' }), { status: 200 });
}) as unknown as typeof fetch;

interface StripeCall { method: string; path: string; idem: string | null; form: URLSearchParams }
let calls: StripeCall[] = [];
let coupons: Set<string>;
let promoByCode: Map<string, string>;
let promoFail: ((n: number) => boolean) | null;
const stripeFetch = (async (url: unknown, init: RequestInit) => {
  const u = new URL(String(url));
  const headers = new Headers(init.headers as HeadersInit);
  const form = new URLSearchParams(typeof init.body === 'string' ? init.body : '');
  const call: StripeCall = { method: init.method ?? 'GET', path: u.pathname, idem: headers.get('idempotency-key'), form };
  calls.push(call);
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
  const missing = json({ error: { type: 'invalid_request_error', code: 'resource_missing', message: 'No such object' } }, 404);
  let m: RegExpMatchArray | null;
  if (call.method === 'GET' && (m = u.pathname.match(/^\/v1\/coupons\/(.+)$/))) {
    return coupons.has(m[1]) ? json({ id: m[1], object: 'coupon' }) : missing;
  }
  if (call.method === 'POST' && u.pathname === '/v1/coupons') {
    coupons.add(form.get('id')!);
    return json({ id: form.get('id'), object: 'coupon' });
  }
  if (call.method === 'POST' && u.pathname === '/v1/promotion_codes') {
    const n = calls.filter((c) => c.path === '/v1/promotion_codes').length;
    if (promoFail?.(n)) return json({ error: { type: 'api_error', message: 'boom' } }, 500);
    const id = `promo_${n}`;
    promoByCode.set(id, form.get('code')!);
    return json({ id, object: 'promotion_code', code: form.get('code') });
  }
  if (call.method === 'GET' && (m = u.pathname.match(/^\/v1\/promotion_codes\/(.+)$/))) {
    return promoByCode.has(m[1]) ? json({ id: m[1], object: 'promotion_code', code: promoByCode.get(m[1]) }) : missing;
  }
  return json({ error: { message: `unexpected ${call.method} ${u.pathname}` } }, 500);
}) as unknown as typeof fetch;
const stripe = () => new Stripe('sk_test_fake', { httpClient: Stripe.createFetchHttpClient(stripeFetch), maxNetworkRetries: 0 });

beforeEach(async () => {
  await resetDb(db);
  emails = []; calls = []; coupons = new Set(); promoByCode = new Map(); promoFail = null;
  vi.stubGlobal('fetch', resendFetch);
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const ENV = {
  DOWNLOAD_SIGNING_KEY: 'test-signing-key-0123456789abcdef-not-real', SITE_URL: 'https://shop.example.test',
  RESEND_API_KEY: 're_test_fake_key', OWNER_EMAIL: 'owner@example.test',
};

async function paidOrder(id: string, p = perusal, o: { school?: string; performances?: number; existing?: string } = {}): Promise<OrderRow> {
  const performances = o.performances ?? (p.kind === 'package' ? 2 : 1);
  await createPendingOrder(db, {
    id, stripeSessionId: `cs_test_${id}`, customerEmail: 'buyer@example.com', schoolName: o.school ?? 'Test Primary School',
    performances, items: [{ sku: p.sku, quantity: p.kind === 'licence' ? performances : 1, unitAmount: p.unitAmount }],
    amountTotal: p.unitAmount,
  } as any);
  await db.prepare(`UPDATE orders SET status = 'paid', existing_licence_number = ? WHERE id = ?`).bind(o.existing ?? null, id).run();
  return (await db.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first()) as OrderRow;
}

function ctx(over: Partial<FulfilmentContext> = {}): FulfilmentContext {
  return {
    db, catalogue, steps: fulfilmentSteps, env: { ...ENV, DELIVERABLES: r2 }, now: () => NOW, stripe: stripe(),
    event: { id: 'evt_1', type: 'checkout.session.completed' }, session: { invoice: null, livemode: false } as any,
    ...over,
  };
}

const promoCalls = () => calls.filter((c) => c.path === '/v1/promotion_codes' && c.method === 'POST');
const couponCreates = () => calls.filter((c) => c.path === '/v1/coupons' && c.method === 'POST');
const credit = (orderId: string) =>
  db.prepare('SELECT * FROM promo_credits WHERE earned_order_id = ?').bind(orderId).first<{ code: string; amount: number; redeemed_order_id: string | null }>();

// ------------------------------------------------------------------ the credit

describe('perusal credit', () => {
  it('is registered before the buyer email and is a side-effect step', () => {
    const names = fulfilmentSteps.map((s) => s.name);
    expect(names.indexOf('perusal-credit')).toBeGreaterThan(-1);
    expect(names.indexOf('perusal-credit')).toBeLessThan(names.indexOf('buyer-email'));
    expect(perusalCreditStep.repeatable).toBeFalsy();
  });

  it('creates the coupon once across two orders and one restricted promotion code per order', async () => {
    await fulfilOrder(await paidOrder('ord_p1'), ctx());
    await fulfilOrder(await paidOrder('ord_p2'), ctx());

    const cc = couponCreates();
    expect(cc).toHaveLength(1);
    expect(cc[0].idem).toBe('ord_p1:perusal-coupon');
    expect(Object.fromEntries(cc[0].form)).toEqual({
      id: `perusal-credit-${perusal.unitAmount}`, amount_off: String(perusal.unitAmount), currency: 'aud',
      duration: 'once', name: 'Perusal credit',
    });
    expect(perusal.unitAmount).toBe(5000);

    const pc = promoCalls();
    expect(pc).toHaveLength(2);
    expect(pc.map((c) => c.idem)).toEqual(['ord_p1:perusal-promo', 'ord_p2:perusal-promo']);
    const f = pc[0].form;
    expect(f.get('promotion[type]')).toBe('coupon');
    expect(f.get('promotion[coupon]')).toBe(`perusal-credit-${perusal.unitAmount}`);
    expect(f.get('max_redemptions')).toBe('1');
    expect(f.get('restrictions[minimum_amount]')).toBe(String(cheapest));
    expect(f.get('restrictions[minimum_amount_currency]')).toBe('aud');
    expect(f.get('metadata[orderId]')).toBe('ord_p1');
    expect(f.get('expires_at')).toBeNull();

    const c1 = (await credit('ord_p1'))!;
    const c2 = (await credit('ord_p2'))!;
    expect(c1.code).toMatch(new RegExp(`^PERUSAL-[${CODE_ALPHABET}]{8}$`));
    expect(c1.code).not.toBe(c2.code);
    expect(c1.amount).toBe(5000);
    expect(f.get('code')).toBe(c1.code);
  });

  it('the buyer email contains the code and the amount; the owner email reports it', async () => {
    await fulfilOrder(await paidOrder('ord_p1'), ctx());
    const code = (await credit('ord_p1'))!.code;
    const [buyer, owner] = emails;
    expect(buyer.body.text).toContain(`Your $50 credit code is ${code}. Enter it at checkout when you buy a complete musical package.`);
    expect(buyer.body.html).toContain(code);
    expect(owner.body.text).toContain(`Perusal credit code issued: ${code}`);
  });

  it('buyerPromoNote can be overridden, and is absent without a code', () => {
    const data = {
      orderId: 'o', musical: 'M', school: 'S', licence: null, links: [], linksExpireAt: '', invoiceUrl: null,
    };
    expect(renderBuyerEmail({ ...data, promoCode: 'PERUSAL-X', promoAmountCents: 5000 }, { buyerPromoNote: 'Use {promoCode} for {creditAmount} off.' }).text)
      .toContain('Use PERUSAL-X for $50 off.');
    expect(renderBuyerEmail(data).text).not.toContain('credit code');
    expect(EMAIL_TEXT.buyerPromoNote).toContain('{promoCode}');
  });

  it('a retry after a later step failed does not create a second code', async () => {
    let n = 0;
    const flaky = (async (u: any, i: RequestInit) => {
      if (String(u).includes('resend') && ++n === 1) return new Response('{}', { status: 500 });
      return resendFetch(u, i);
    }) as unknown as typeof fetch;
    vi.stubGlobal('fetch', flaky);
    await expect(fulfilOrder(await paidOrder('ord_p1'), ctx())).rejects.toThrow();
    expect(promoCalls()).toHaveLength(1);
    const code = (await credit('ord_p1'))!.code;

    const retry = await fulfilOrder((await db.prepare('SELECT * FROM orders WHERE id = ?').bind('ord_p1').first()) as OrderRow, ctx());
    expect(retry.outcome).toBe('fulfilled');
    expect(promoCalls()).toHaveLength(1);
    expect((await db.prepare('SELECT * FROM promo_credits').all()).results).toHaveLength(1);
    expect(emails.at(-2)!.body.text).toContain(code);
  });

  it('if the code was created at Stripe but not stored, a retry sends the same code and key', async () => {
    const o = await paidOrder('ord_p1');
    await db.prepare('CREATE TRIGGER no_credit BEFORE INSERT ON promo_credits BEGIN SELECT RAISE(ABORT, \'x\'); END').run();
    await expect(fulfilOrder(o, ctx())).rejects.toThrow();
    await db.prepare('DROP TRIGGER no_credit').run();
    await fulfilOrder(o, ctx());
    const pc = promoCalls();
    expect(pc).toHaveLength(2);
    expect(pc[1].idem).toBe(pc[0].idem);
    expect(pc[1].form.get('code')).toBe(pc[0].form.get('code'));
    expect(await credit('ord_p1')).not.toBeNull();
  });

  it('is off when perusalCredit is false: no Stripe call, no code, no note', async () => {
    const off = { ...catalogue, licence: { ...catalogue.licence, perusalCredit: false } };
    await fulfilOrder(await paidOrder('ord_p1'), ctx({ catalogue: off }));
    expect(calls).toHaveLength(0);
    expect(await credit('ord_p1')).toBeNull();
    expect(emails[0].body.text).not.toContain('credit code');
  });

  it('other products earn no credit', async () => {
    await fulfilOrder(await paidOrder('ord_k1', pkg), ctx());
    expect(calls).toHaveLength(0);
    expect(await credit('ord_k1')).toBeNull();
  });

  it('perusalCreditMonths sets an expiry from the order date; absent means none', async () => {
    const withExpiry = { ...catalogue, licence: { ...catalogue.licence, perusalCreditMonths: 12 } };
    const o = await paidOrder('ord_p1');
    await fulfilOrder(o, ctx({ catalogue: withExpiry }));
    const expected = Math.floor(Date.UTC(new Date(o.created_at).getUTCFullYear() + 1, new Date(o.created_at).getUTCMonth(),
      new Date(o.created_at).getUTCDate(), new Date(o.created_at).getUTCHours(), new Date(o.created_at).getUTCMinutes(),
      new Date(o.created_at).getUTCSeconds(), new Date(o.created_at).getUTCMilliseconds()) / 1000);
    expect(Number(promoCalls()[0].form.get('expires_at'))).toBe(expected);
  });

  it('the code is deterministic per order and key, and uses no ambiguous characters', async () => {
    expect(await perusalCodeFor('ord_1', 'k')).toBe(await perusalCodeFor('ord_1', 'k'));
    expect(await perusalCodeFor('ord_1', 'k')).not.toBe(await perusalCodeFor('ord_1', 'k2'));
    expect(await perusalCodeFor('ord_1', 'k')).not.toBe(await perusalCodeFor('ord_2', 'k'));
    expect(CODE_ALPHABET).not.toMatch(/[01OILSBZ258]/);
  });

  it('a Stripe failure fails the run so the webhook retries, and nothing is recorded', async () => {
    promoFail = () => true;
    await expect(fulfilOrder(await paidOrder('ord_p1'), ctx())).rejects.toThrow();
    expect(await credit('ord_p1')).toBeNull();
    expect(emails).toHaveLength(0);
  });
});

// ------------------------------------------------------------------ redemption

const SECRET = 'whsec_test_fake_secret';
const signer = new Stripe('sk_test_fake');
function packageSession(id: string, orderId: string, discounts: unknown, extra: Record<string, unknown> = {}) {
  return {
    id, object: 'checkout.session', mode: 'payment', payment_status: 'paid', status: 'complete',
    amount_total: pkg.unitAmount - 5000, currency: 'aud', customer_details: { email: 'buyer@example.com' },
    custom_fields: [{ key: 'schoolname', type: 'text', text: { value: 'Test Primary School' } }],
    metadata: { orderId, sku: pkg.sku, performances: '2', includedPerformances: '2' },
    payment_intent: `pi_${id}`, invoice: null, livemode: false, discounts,
    total_details: { amount_discount: 5000 }, ...extra,
  };
}
async function deliverSession(session: Record<string, unknown>, evtId: string) {
  const payload = JSON.stringify({
    id: evtId, object: 'event', api_version: '2026-11-18.endive', created: Math.floor(Date.now() / 1000), livemode: false,
    pending_webhooks: 1, request: { id: null, idempotency_key: null }, type: 'checkout.session.completed', data: { object: session },
  });
  const header = signer.webhooks.generateTestHeaderString({ payload, secret: SECRET });
  return handleWebhook(new Request('https://example.test/api/webhook', { method: 'POST', headers: { 'stripe-signature': header }, body: payload }),
    { DB: db, STRIPE_SECRET_KEY: 'sk_test_fake', STRIPE_WEBHOOK_SECRET: SECRET },
    { catalogue, steps: [], fetch: stripeFetch, now: () => NOW });
}
async function pendingPackage(id: string, sessionId: string) {
  await createPendingOrder(db, {
    id, stripeSessionId: sessionId, customerEmail: '', schoolName: '', performances: 2,
    items: [{ sku: pkg.sku, quantity: 1, unitAmount: pkg.unitAmount }], amountTotal: pkg.unitAmount,
  } as any);
}

describe('redemption tracking', () => {
  async function earned() {
    await fulfilOrder(await paidOrder('ord_p1'), ctx());
    const code = (await credit('ord_p1'))!.code;
    return { code, promoId: [...promoByCode.entries()].find(([, c]) => c === code)![0] };
  }

  it('a later package order using the code marks it redeemed; a replay does not double-redeem', async () => {
    const { code, promoId } = await earned();
    await pendingPackage('ord_k1', 'cs_test_k1');
    const s = packageSession('cs_test_k1', 'ord_k1', [{ coupon: 'perusal-credit-5000', promotion_code: promoId }]);
    expect((await deliverSession(s, 'evt_k1')).status).toBe(200);
    let row = (await getPromoCredit(db, code))!;
    expect(row.redeemed_order_id).toBe('ord_k1');
    const redeemedAt = row.redeemed_at;
    expect(calls.filter((c) => c.path === `/v1/promotion_codes/${promoId}`)).toHaveLength(1);

    // Same order, a different event id (e.g. async_payment_succeeded after completed): still one redemption.
    expect((await deliverSession(s, 'evt_k1b')).status).toBe(200);
    row = (await getPromoCredit(db, code))!;
    expect(row.redeemed_order_id).toBe('ord_k1');
    expect(row.redeemed_at).toBe(redeemedAt);

    // Another order cannot take over a redeemed code.
    await pendingPackage('ord_k2', 'cs_test_k2');
    await deliverSession(packageSession('cs_test_k2', 'ord_k2', [{ coupon: 'c', promotion_code: promoId }]), 'evt_k2');
    expect((await getPromoCredit(db, code))!.redeemed_order_id).toBe('ord_k1');
  });

  it('reads total_details.breakdown too, and an expanded promotion code object needs no lookup', async () => {
    const { code, promoId } = await earned();
    await pendingPackage('ord_k1', 'cs_test_k1');
    const s = packageSession('cs_test_k1', 'ord_k1', null, {
      total_details: { amount_discount: 5000, breakdown: { discounts: [{ amount: 5000, discount: { promotion_code: { id: promoId, code } } }] } },
    });
    await deliverSession(s, 'evt_k1');
    expect((await getPromoCredit(db, code))!.redeemed_order_id).toBe('ord_k1');
    expect(calls.filter((c) => c.path.startsWith('/v1/promotion_codes/'))).toHaveLength(0);
  });

  it('a foreign promotion code is ignored and the order still fulfils', async () => {
    promoByCode.set('promo_other', 'SPRING10');
    await earned();
    await pendingPackage('ord_k1', 'cs_test_k1');
    const res = await deliverSession(packageSession('cs_test_k1', 'ord_k1', [{ coupon: 'x', promotion_code: 'promo_other' }]), 'evt_k1');
    expect(res.status).toBe(200);
    expect((await db.prepare('SELECT status FROM orders WHERE id = ?').bind('ord_k1').first<{ status: string }>())!.status).toBe('fulfilled');
    expect((await db.prepare('SELECT * FROM promo_credits WHERE redeemed_order_id IS NOT NULL').all()).results).toHaveLength(0);
  });

  it('trackRedemption returns the code and discount, and null for no discounts', async () => {
    const { code, promoId } = await earned();
    await pendingPackage('ord_k1', 'cs_test_k1');
    const s = packageSession('cs_test_k1', 'ord_k1', [{ coupon: 'c', promotion_code: promoId }]) as any;
    expect(await trackRedemption(db, stripe(), packageSession('cs_test_k1', 'ord_k1', null) as any, 'ord_k1')).toBeNull();
    expect(await trackRedemption(db, stripe(), s, 'ord_k1')).toEqual({ code, discountCents: 5000 });
    expect(await trackRedemption(db, stripe(), s, 'ord_k1')).toEqual({ code, discountCents: 5000 });
  });

  it('the owner email reports the redeemed code and discount', async () => {
    const { code } = await earned();
    emails = [];
    await fulfilOrder(await paidOrder('ord_k1', pkg), ctx({ redeemedPromo: { code, discountCents: 5000 } }));
    const owner = emails.at(-1)!;
    expect(owner.body.text).toContain(`Perusal credit code redeemed: ${code} ($50.00 off)`);
  });
});

// ----------------------------------------------------------- amended licences

const licenceOf = async (orderId: string) =>
  (await db.prepare('SELECT * FROM licences WHERE order_id = ?').bind(orderId).first<LicenceRow>())!;

describe('amended licences and the school check', () => {
  async function original() {
    const r = await fulfilOrder(await paidOrder('ord_orig', pkg, { school: "St. Mary's Primary School" }), ctx());
    return r.licenceNumber!;
  }

  it('normaliseSchool ignores case, spacing and punctuation only', () => {
    expect(normaliseSchool("  St. Mary's   PRIMARY School ")).toBe(normaliseSchool('st marys primary school'));
    expect(normaliseSchool('St Marys PS')).not.toBe(normaliseSchool('St Marys Primary School'));
  });

  it('checkAmendedLicence: none, unknown, matched, mismatch', () => {
    const found = { licence_number: 'EP-2026-0001', school_name: 'A School' } as LicenceRow;
    expect(checkAmendedLicence(null, null, 'x')).toBeNull();
    expect(checkAmendedLicence('EP-2024-9', null, 'x')).toEqual({ result: 'unknown-number', licenceNumber: 'EP-2024-9' });
    expect(checkAmendedLicence('EP-2026-0001', found, 'a  school!')?.result).toBe('matched');
    expect(checkAmendedLicence('EP-2026-0001', found, 'B School')?.result).toBe('school-mismatch');
  });

  it('a matching school amends the licence; its PDF names the amended licence and the extra performances', async () => {
    const first = await original();
    emails = [];
    await fulfilOrder(await paidOrder('ord_x', lic, { school: 'st marys  primary school', performances: 3, existing: first }), ctx());
    const l = await licenceOf('ord_x');
    expect(l.amends_licence_number).toBe(first);
    expect(l.performances).toBe(3);
    const pdf = Buffer.from(emails[0].body.attachments[0].content, 'base64');
    const text = pdfText(new Uint8Array(pdf));
    expect(text).toContain(`${LICENCE_TEXT.amends} ${first}`);
    expect(emails.at(-1)!.body.text).not.toContain('LICENCE CHECK');
  });

  it('a mismatching school gets a standalone licence and a prominent owner warning', async () => {
    const first = await original();
    emails = [];
    const r = await fulfilOrder(await paidOrder('ord_x', lic, { school: 'Other High School', performances: 1, existing: first }), ctx());
    expect(r.outcome).toBe('fulfilled');
    const l = await licenceOf('ord_x');
    expect(l.amends_licence_number).toBeNull();
    expect(l.musical_slug).toBe('');
    const pdf = pdfText(new Uint8Array(Buffer.from(emails[0].body.attachments[0].content, 'base64')));
    expect(pdf).not.toContain(LICENCE_TEXT.amends);
    const owner = emails.at(-1)!.body.text as string;
    expect(owner.startsWith('LICENCE CHECK:')).toBe(true);
    expect(owner).toContain(first);
    expect(owner).toContain('Other High School');
    expect(owner).toContain("St. Mary's Primary School");
    expect(owner).toContain('standalone');
  });

  it('records licenceCheck in job.outputs', async () => {
    const first = await original();
    let seen: unknown;
    const spy = { name: 'spy', run: async (j: any) => { seen = j.outputs.licenceCheck; } };
    await fulfilOrder(await paidOrder('ord_x', lic, { school: 'Other High School', existing: first }), ctx({ steps: [spy] }));
    expect(seen).toBe('school-mismatch');
  });

  it('an unknown number stays standalone, shown as supplied, with no warning', async () => {
    await original();
    emails = [];
    await fulfilOrder(await paidOrder('ord_x', lic, { school: 'Any School', existing: 'EP-2024-0042' }), ctx());
    const l = await licenceOf('ord_x');
    expect(l.amends_licence_number).toBeNull();
    const pdf = pdfText(new Uint8Array(Buffer.from(emails[0].body.attachments[0].content, 'base64')));
    expect(pdf).toContain(`${LICENCE_TEXT.amends} EP-2024-0042`);
    expect(emails.at(-1)!.body.text).not.toContain('LICENCE CHECK');
  });
});
