import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import type { Catalogue } from '../../src/lib/catalogue';
import { createPendingOrder, type D1Database, type OrderRow } from '../../src/lib/db';
import {
  EMAIL_TEXT, EmailConfigError, EmailSendError, escapeHtml, fill, renderBuyerEmail, renderOwnerEmail, sendEmail,
} from '../../src/lib/email';
import { createSendLinks } from '../../src/lib/email-resend';
import { fulfilOrder, type FulfilmentContext } from '../../src/lib/fulfilment';
import {
  buyerEmailStep, downloadLinksStep, fulfilmentSteps, licencePdfStep, ownerEmailStep,
} from '../../src/lib/fulfilment-steps';
import { handleResend, type ResendEnv } from '../../src/lib/resend-handler';
import { resetDb } from './helpers/d1';
import { pdfText } from './helpers/pdf-text';

vi.mock('../../src/lib/catalogue', () => ({ getCatalogue: () => { throw new Error('use deps.catalogue'); } }));

const catalogue = buildCatalogue(resolve(__dirname, '../..')) as Catalogue;
const products = Object.values(catalogue.products);
const pkg = products.find((p) => p.kind === 'package' && p.sku.includes('prize'))!;
const choreo = products.find((p) => p.kind === 'choreography')!;
const perusal = products.find((p) => p.kind === 'perusal')!;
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

// ------------------------------------------------------------ mocked Resend

interface Sent { url: string; headers: Record<string, string>; body: any }
let sent: Sent[] = [];
let resendStatus: (n: number, body: any) => number = () => 200;
const resendFetch = (async (url: unknown, init: RequestInit) => {
  const body = JSON.parse(String(init.body));
  sent.push({ url: String(url), headers: init.headers as Record<string, string>, body });
  const status = resendStatus(sent.length, body);
  return new Response(JSON.stringify(status < 300 ? { id: 'em_1' } : { message: 'nope' }), { status });
}) as unknown as typeof fetch;

beforeEach(async () => {
  await resetDb(db);
  sent = [];
  resendStatus = () => 200;
  vi.stubGlobal('fetch', resendFetch);
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const ENV = {
  DOWNLOAD_SIGNING_KEY: 'test-signing-key-0123456789abcdef-not-real', SITE_URL: 'https://shop.example.test',
  RESEND_API_KEY: 're_test_fake_key', OWNER_EMAIL: 'owner@example.test',
};
const msg = { to: 'b@example.com', subject: 'S', html: '<p>x</p>', text: 'x' };

// -------------------------------------------------------------- sendEmail

describe('sendEmail', () => {
  it('posts the documented request to Resend', async () => {
    await sendEmail({ RESEND_API_KEY: 're_test_fake_key' }, {
      ...msg, subject: 'Line\r\nBreak', replyTo: 'reply@example.test',
      attachments: [{ filename: 'EP-1.pdf', content: new Uint8Array([37, 80, 68, 70]), contentType: 'application/pdf' }],
    }, { idempotencyKey: 'ord_1:buyer-email' });
    expect(sent).toHaveLength(1);
    const s = sent[0];
    expect(s.url).toBe('https://api.resend.com/emails');
    expect(s.headers.authorization).toBe('Bearer re_test_fake_key');
    expect(s.headers['idempotency-key']).toBe('ord_1:buyer-email');
    expect(s.headers['content-type']).toBe('application/json');
    expect(s.body).toEqual({
      from: 'EPmusic <orders@epmusic.com.au>', to: ['b@example.com'], reply_to: 'reply@example.test',
      subject: 'Line Break', html: '<p>x</p>', text: 'x',
      attachments: [{ filename: 'EP-1.pdf', content: 'JVBERg==', content_type: 'application/pdf' }],
    });
  });

  it('EMAIL_FROM overrides the default sender', async () => {
    await sendEmail({ RESEND_API_KEY: 'k', EMAIL_FROM: 'Test <t@example.test>' }, msg, { idempotencyKey: 'k1' });
    expect(sent[0].body.from).toBe('Test <t@example.test>');
  });

  it('a missing or blank key is a clear config error and nothing is sent', async () => {
    await expect(sendEmail({}, msg, { idempotencyKey: 'k' })).rejects.toThrow(EmailConfigError);
    await expect(sendEmail({ RESEND_API_KEY: '  ' }, msg, { idempotencyKey: 'k' })).rejects.toThrow('RESEND_API_KEY is not set');
    expect(sent).toHaveLength(0);
  });

  it('a non-2xx throws', async () => {
    resendStatus = () => 422;
    await expect(sendEmail({ RESEND_API_KEY: 'k' }, msg, { idempotencyKey: 'k' })).rejects.toThrow(EmailSendError);
  });
});

// -------------------------------------------------------------- rendering

const buyerData = {
  orderId: 'ord_1', musical: 'The Prize', school: 'Test Primary School',
  licence: { number: 'EP-2026-0001', expiresAt: '2028-05-23T01:02:03.000Z' },
  links: [{ label: 'Script.pdf', url: 'https://shop.example.test/dl/abc' }],
  linksExpireAt: '2026-12-23T01:02:03.000Z', invoiceUrl: 'https://invoice.stripe.com/i/x',
};

describe('rendering', () => {
  it('issue #45: greets the contact by name, groups under bold headings, no Google Drive, no emoji', () => {
    const b = renderBuyerEmail({ ...buyerData, contactName: 'Rhonda', isPackage: true, playlistUrl: 'https://www.youtube.com/playlist?list=x' });
    expect(b.text.startsWith('Hi Rhonda,\n\nI’m thrilled to send you the complete musical package for The Prize by EPmusic!')).toBe(true);
    for (const h of ['CORE MATERIALS', 'Full Production Package', 'Choreography Videos', 'Performing Rights Licence', 'Need a hand?', 'Share Your Show Details', 'Stay in Touch & Get Inspired']) {
      expect(b.text).toContain(h);
      expect(b.html).toContain(`<strong>${h.replace('&', '&amp;')}</strong>`);
    }
    expect(b.text).toContain('Warmest wishes,\nElisa\nEPmusic');
    expect(b.text).not.toMatch(/google drive/i);
    expect(b.text).not.toMatch(/\p{Extended_Pictographic}/u);
  });
  it('issue #45: no contact name gives a plain greeting; a non-package order keeps the plain opening', () => {
    const b = renderBuyerEmail({ ...buyerData, licence: null });
    expect(b.text.startsWith('Hello,\n\nThank you for your order of The Prize.')).toBe(true);
    expect(b.text).not.toContain('Full Production Package');
  });
  it('escapes every interpolated value, in html only', () => {
    const evil = `<script>alert("x")</script> & 'Co'`;
    const b = renderBuyerEmail({ ...buyerData, school: evil, musical: evil, links: [{ label: evil, url: 'https://x.test/?a=1&b="2"' }] });
    expect(b.html).not.toContain('<script>');
    expect(b.html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;Co&#39;');
    expect(b.html).toContain('href="https://x.test/?a=1&amp;b=&quot;2&quot;"');
    expect(b.text).toContain(evil);
    const o = renderOwnerEmail({
      orderId: 'o', musical: evil, productName: evil, school: evil, buyerEmail: '"><b>@x.test', performances: 1,
      datesAndVenue: evil, amountCents: 100, catalogueTotalCents: 100, licence: null, paymentUrl: null,
    });
    expect(o.html).not.toMatch(/<script|<b>/);
    expect(o.subject).toContain(evil); // subjects are plain text, not html
    expect(escapeHtml(`<&>"'`)).toBe('&lt;&amp;&gt;&quot;&#39;');
  });

  it('refuses non-http(s) links as hrefs', () => {
    const b = renderBuyerEmail({ ...buyerData, invoiceUrl: 'javascript:alert(1)' });
    expect(b.html).not.toContain('href="javascript');
  });

  it('substitutes placeholders and leaves unknown ones alone', () => {
    expect(fill('{musical} / {school} / {nope}', { musical: 'M', school: 'S' })).toBe('M / S / {nope}');
    const b = renderBuyerEmail(buyerData, {
      buyerSubject: 'Order {orderId}: {musical} for {school}', buyerLicenceNote: 'Licence {licenceNumber} ends {expiryDate}.',
    });
    expect(b.subject).toBe('Order ord_1: The Prize for Test Primary School');
    expect(b.text).toContain('Licence EP-2026-0001 ends 23 May 2028.');
  });

  it('uses the defaults when settings are absent or empty', () => {
    for (const s of [undefined, {}, { buyerSubject: '', buyerIntro: '   ', buyerSignoff: null }]) {
      const b = renderBuyerEmail(buyerData, s);
      expect(b.subject).toBe('Your EPmusic order: The Prize');
      expect(b.text).toContain(fill(EMAIL_TEXT.buyerIntro, { musical: 'The Prize' }));
      expect(b.text).toContain(EMAIL_TEXT.buyerSignoff);
      expect(b.text).toContain('They work until 23 December 2026');
      expect(b.text).toContain('reply to this email');
    }
  });

  it('always has a text part with every link, and uses neutral inline styles only', () => {
    const b = renderBuyerEmail(buyerData);
    expect(b.text).toContain('- Script.pdf: https://shop.example.test/dl/abc');
    expect(b.html).not.toMatch(/<style|<link|<img/);
    expect([...b.html.matchAll(/#[0-9a-f]{6}/gi)].map((m) => m[0].toLowerCase()).every((c) => ['#222222', '#555555', '#cccccc', '#ffffff'].includes(c))).toBe(true);
  });
});

// ------------------------------------------------------- fulfilment steps

async function paidOrder(id: string, p = pkg, over: Record<string, unknown> = {}): Promise<OrderRow> {
  await createPendingOrder(db, {
    id, stripeSessionId: `cs_test_${id}`, customerEmail: 'buyer@example.com', schoolName: 'Test Primary School',
    performances: p.kind === 'package' ? 2 : 1, items: [{ sku: p.sku, quantity: 1, unitAmount: p.unitAmount }],
    amountTotal: p.unitAmount,
  } as any);
  await db.prepare(`UPDATE orders SET status = 'paid', stripe_payment_intent_id = 'pi_test_1', performance_details = ? WHERE id = ?`)
    .bind((over.details as string) ?? null, id).run();
  return (await db.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first()) as OrderRow;
}

function ctx(over: Partial<FulfilmentContext> & { invoice?: any; retrieve?: (id: string) => Promise<any> } = {}): FulfilmentContext {
  const { retrieve, ...rest } = over;
  return {
    db, catalogue, steps: fulfilmentSteps, env: { ...ENV, DELIVERABLES: r2 }, now: () => NOW,
    event: { id: 'evt_1', type: 'checkout.session.completed' },
    session: { invoice: 'in_test_1', livemode: false } as any,
    stripe: { invoices: { retrieve: retrieve ?? (async () => ({ hosted_invoice_url: 'https://invoice.stripe.com/i/test_1' })) } } as any,
    ...rest,
  };
}

describe('full fulfilment run', () => {
  it('step order is licence-pdf, download-links, perusal-credit, buyer-email, owner-email; emails are side effects', () => {
    expect(fulfilmentSteps.map((s) => s.name)).toEqual(['licence-pdf', 'download-links', 'perusal-credit', 'buyer-email', 'owner-email']);
    expect(buyerEmailStep.repeatable).toBeFalsy();
    expect(ownerEmailStep.repeatable).toBeFalsy();
  });

  it('sends exactly one buyer and one owner email, with licence attached and invoice link', async () => {
    const order = await paidOrder('ord_a', pkg, { details: '14 June, school hall' });
    const res = await fulfilOrder(order, ctx());
    expect(res.outcome).toBe('fulfilled');
    expect(sent).toHaveLength(2);
    const [buyer, owner] = sent;

    expect(buyer.body.to).toEqual(['buyer@example.com']);
    expect(buyer.body.reply_to).toBe('epmusicmail@gmail.com');
    expect(buyer.headers['idempotency-key']).toBe('ord_a:buyer-email');
    expect(buyer.body.subject).toBe(`Your EPmusic order: ${pkg.musicalTitle}`);
    expect(buyer.body.text).toContain(res.licenceNumber);
    expect(buyer.body.text).toContain('Test Primary School');
    expect(buyer.body.text).toContain('23 May 2028');
    expect(buyer.body.text).toContain('https://shop.example.test/dl/');
    expect(buyer.body.text).toContain('https://invoice.stripe.com/i/test_1');
    expect(buyer.body.attachments).toHaveLength(2);
    expect(buyer.body.attachments[0].filename).toBe(`${res.licenceNumber}.pdf`);
    expect(buyer.body.attachments[0].content_type).toBe('application/pdf');
    expect(Buffer.from(buyer.body.attachments[0].content, 'base64').subarray(0, 5).toString()).toBe('%PDF-');

    expect(owner.body.to).toEqual(['owner@example.test']);
    expect(owner.headers['idempotency-key']).toBe('ord_a:owner-email');
    expect(owner.body.attachments).toBeUndefined();
    for (const bit of ['ord_a', 'Test Primary School', 'buyer@example.com', '14 June, school hall', res.licenceNumber!, '$250.00']) {
      expect(owner.body.text).toContain(bit);
    }
    expect(owner.body.text).toContain('https://dashboard.stripe.com/test/payments/pi_test_1');
    expect(owner.body.text).not.toContain('discount');
  });

  it('C-17: the answers reach the licence rows and both emails (owner: all of it; buyer: only what is useful to them)', async () => {
    const order = await paidOrder('ord_c17');
    await db.prepare(
      `UPDATE orders SET contact_name = ?, how_heard = ?, how_heard_other = ?, performance_dates = ?, performance_venue = ?, performance_details = ? WHERE id = ?`,
    ).bind('Pat Smith', 'other', 'A friend at a conference', '12 and 13 June', 'St Test hall', 'Dates: 12 and 13 June. Venue: St Test hall', 'ord_c17').run();
    const res = await fulfilOrder({ ...order, contact_name: 'Pat Smith' }, ctx());
    expect(res.outcome).toBe('fulfilled');
    const [buyer, owner] = sent;

    const pdf = pdfText(new Uint8Array(Buffer.from(buyer.body.attachments[0].content, 'base64'))).replace(/\s+/g, ' ');
    expect(pdf).toContain('DATE/S OF PERFORMANCE/S: 12 and 13 June PERFORMANCE VENUE: St Test hall DATE OF ISSUE:');

    expect(buyer.body.text).toContain('Contact person: Pat Smith');
    expect(buyer.body.text).toContain('Performance dates: 12 and 13 June');
    expect(buyer.body.text).toContain('Performance venue: St Test hall');
    expect(buyer.body.text).not.toContain('A friend at a conference');
    expect(buyer.body.text).not.toContain('How they heard');
    expect(buyer.body.text).toContain('Hi Pat Smith,');
    expect(buyer.body.text).toContain('complete musical package for');
    expect(buyer.body.to).toEqual(['buyer@example.com']);

    for (const line of [
      'School: Test Primary School', 'Contact person: Pat Smith', 'Buyer email: buyer@example.com',
      'How they heard about us: Other: A friend at a conference', 'Performances: 2',
      'Performance dates: 12 and 13 June', 'Performance venue: St Test hall',
    ]) expect(owner.body.text).toContain(line);
    // The old combined row is for orders that have no separate answers.
    expect(owner.body.text).not.toContain('Dates and venue');
    expect(owner.body.html).toContain('A friend at a conference');
  });

  it('C-17: an order with no answers (older, or a reduced form) keeps the old rows and shows no empty lines', async () => {
    const order = await paidOrder('ord_old', pkg, { details: '14 June, school hall' });
    await fulfilOrder(order, ctx());
    const [buyer, owner] = sent;
    expect(owner.body.text).toContain('Dates and venue: 14 June, school hall');
    for (const label of ['Contact person', 'How they heard', 'Performance dates', 'Performance venue']) {
      expect(owner.body.text).not.toContain(label);
      expect(buyer.body.text).not.toContain(label);
    }
    const pdf = pdfText(new Uint8Array(Buffer.from(buyer.body.attachments[0].content, 'base64'))).replace(/\s+/g, ' ');
    expect(pdf).toContain('DATE/S OF PERFORMANCE/S: PERFORMANCE VENUE: 14 June, school hall DATE OF ISSUE:');
  });

  it('C-17: the owner email words the how-heard option with the editor\'s labels', async () => {
    const order = await paidOrder('ord_lab');
    await db.prepare('UPDATE orders SET how_heard = ? WHERE id = ?').bind('social', 'ord_lab').run();
    const cat = { ...catalogue, checkoutForm: { howHeardSocial: 'Facebook or Insta' } } as Catalogue;
    await fulfilOrder({ ...order, how_heard: 'social' }, ctx({ catalogue: cat }));
    expect(sent[1].body.text).toContain('How they heard about us: Facebook or Insta');
  });

  it('owner email: falls back to the contact email, shows a promotion-code discount, and a live link has no test/', async () => {
    const order = await paidOrder('ord_b');
    await db.prepare('UPDATE orders SET amount_total = ? WHERE id = ?').bind(pkg.unitAmount - 5000, 'ord_b').run();
    const env = { ...ENV, DELIVERABLES: r2, OWNER_EMAIL: '' };
    await fulfilOrder(order, ctx({ env, session: { invoice: null, livemode: true } as any }));
    const owner = sent[1];
    expect(owner.body.to).toEqual(['epmusicmail@gmail.com']);
    expect(owner.body.text).toContain('Promotion code discount: $50.00 (catalogue total $250.00)');
    expect(owner.body.text).toContain('Amount paid: $200.00');
    expect(owner.body.text).toContain('https://dashboard.stripe.com/payments/pi_test_1');
    expect(owner.body.text).not.toContain('/test/');
  });

  it('invoice link: from the Stripe invoice when present; fallback text when not, without failing', async () => {
    const calls: string[] = [];
    await fulfilOrder(await paidOrder('ord_c'), ctx({ retrieve: async (id) => { calls.push(id); return { hosted_invoice_url: 'https://invoice.stripe.com/i/c' }; } }));
    expect(calls).toEqual(['in_test_1']);
    expect(sent[0].body.text).toContain('https://invoice.stripe.com/i/c');
    expect(sent[0].body.text).not.toContain(EMAIL_TEXT.buyerInvoiceFallback);

    sent = [];
    await fulfilOrder(await paidOrder('ord_d'), ctx({ retrieve: async () => ({ hosted_invoice_url: null }) }));
    expect(sent[0].body.text).toContain(EMAIL_TEXT.buyerInvoiceFallback);

    sent = [];
    await fulfilOrder(await paidOrder('ord_e'), ctx({ retrieve: async () => { throw new Error('stripe down'); } }));
    expect(sent).toHaveLength(2);
    expect(sent[0].body.text).toContain(EMAIL_TEXT.buyerInvoiceFallback);

    sent = [];
    await fulfilOrder(await paidOrder('ord_f'), ctx({ session: { invoice: null } as any }));
    expect(sent[0].body.text).toContain(EMAIL_TEXT.buyerInvoiceFallback);
  });

  it('a retry after the owner email failed does not resend the buyer email, but sends the owner email', async () => {
    const order = await paidOrder('ord_g');
    resendStatus = (n) => (n === 2 ? 500 : 200);
    await expect(fulfilOrder(order, ctx())).rejects.toThrow('Resend responded 500');
    expect(sent.map((s) => s.headers['idempotency-key'])).toEqual(['ord_g:buyer-email', 'ord_g:owner-email']);
    const steps = await db.prepare('SELECT step FROM fulfilment_steps WHERE order_id = ?').bind('ord_g').all<{ step: string }>();
    expect(steps.results.map((r) => r.step).sort()).toEqual(['buyer-email', 'perusal-credit']);

    sent = [];
    resendStatus = () => 200;
    const again = await fulfilOrder((await db.prepare('SELECT * FROM orders WHERE id = ?').bind('ord_g').first()) as OrderRow, ctx());
    expect(again.outcome).toBe('fulfilled');
    expect(sent.map((s) => s.headers['idempotency-key'])).toEqual(['ord_g:owner-email']);
  });

  it('a missing Resend key fails the run (so the webhook returns 500 and Stripe retries)', async () => {
    const order = await paidOrder('ord_h');
    await expect(fulfilOrder(order, ctx({ env: { ...ENV, RESEND_API_KEY: undefined, DELIVERABLES: r2 } }))).rejects.toThrow('RESEND_API_KEY');
    expect(sent).toHaveLength(0);
  });

  it.each([['choreography', choreo], ['perusal', perusal]])('%s product: links, no licence, no attachment', async (_k, p) => {
    const order = await paidOrder(`ord_${p.kind}`, p);
    // The perusal credit (C-07) has its own tests; here it is off so no Stripe call is needed.
    const off = { ...catalogue, licence: { ...catalogue.licence, perusalCredit: false } };
    const res = await fulfilOrder(order, ctx({ catalogue: off }));
    expect(res.licenceNumber).toBeNull();
    expect(sent).toHaveLength(2);
    expect(sent[0].body.attachments).toEqual([expect.objectContaining({ filename: expect.stringMatching(/^EPmusic-receipt-/) })]);
    expect(sent[0].body.text).not.toContain('Performing Rights Licence');
    expect(sent[0].body.subject).toContain(p.musicalTitle || p.name);
    expect(sent[1].body.text).not.toContain('Licence number');
  });
});

// ---------------------------------------------------------------- resend

describe('resend links', () => {
  const siteEnv = (): ResendEnv => ({ DB: db, DELIVERABLES: r2, ...ENV, ACCESS_TEAM_DOMAIN: 't', ACCESS_AUD: 'a' } as any);

  async function fulfilled(id: string) {
    const res = await fulfilOrder(await paidOrder(id), ctx({
      steps: [licencePdfStep, downloadLinksStep],
    }));
    return res.order;
  }

  it('emails fresh links and the stored licence to newEmail', async () => {
    const order = await fulfilled('ord_r');
    const req = new Request('https://shop.example.test/api/admin/resend', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ orderId: order.id, newEmail: 'new@example.com' }),
    });
    const res = await handleResend(req, siteEnv(), {
      catalogue, now: () => NOW, verifyAccess: async () => ({ subject: 'admin@example.test' } as any),
      sendLinks: createSendLinks({ catalogue, now: () => NOW }),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).sent).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].body.to).toEqual(['new@example.com']);
    expect(sent[0].headers['idempotency-key']).toBe(`${order.id}:resend:new@example.com:2026-11-23T01:02`);
    expect(sent[0].body.text).toContain('https://shop.example.test/dl/');
    expect(sent[0].body.attachments[0].filename).toBe(`${order.licence_number}.pdf`);
    expect(Buffer.from(sent[0].body.attachments[0].content, 'base64').subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('resending in the same minute to a different address uses a different idempotency key (C-10)', async () => {
    const order = await paidOrder('ord_k', choreo);
    const send = createSendLinks({ catalogue, now: () => NOW });
    const args = { order, product: choreo, links: [], expiresAt: '2026-12-23T01:02:03.000Z', requestedBy: 'admin', env: siteEnv() };
    await send({ ...args, to: 'one@example.com' });
    await send({ ...args, to: 'two@example.com' });
    expect(sent.map((s) => s.headers['idempotency-key'])).toEqual([
      `${order.id}:resend:one@example.com:2026-11-23T01:02`, `${order.id}:resend:two@example.com:2026-11-23T01:02`,
    ]);
  });

  it('defaults to the order email and sends without attachment when no licence is stored', async () => {
    const order = await paidOrder('ord_s', choreo);
    await createSendLinks({ catalogue, now: () => NOW })({
      order, product: choreo, to: order.customer_email, links: [{ label: 'a.mp4', url: 'https://shop.example.test/dl/x' }],
      expiresAt: '2026-12-23T01:02:03.000Z', requestedBy: 'admin', env: siteEnv(),
    });
    expect(sent[0].body.to).toEqual(['buyer@example.com']);
    expect(sent[0].body.attachments).toBeUndefined();
  });

  it('a Resend failure surfaces as the handler\'s 502 with the links still returned', async () => {
    const order = await fulfilled('ord_t');
    resendStatus = () => 500;
    const req = new Request('https://shop.example.test/api/admin/resend', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ orderId: order.id }),
    });
    const res = await handleResend(req, siteEnv(), {
      catalogue, now: () => NOW, verifyAccess: async () => ({ subject: 'admin@example.test' } as any),
      sendLinks: createSendLinks({ catalogue, now: () => NOW }),
    });
    expect(res.status).toBe(502);
    expect(((await res.json()) as any).links.length).toBeGreaterThan(0);
  });
});
