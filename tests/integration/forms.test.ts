// Invoice request, contact form, admin resend and the live-key refusal.
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { getPlatformProxy } from 'wrangler';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Catalogue } from '../../src/lib/catalogue';
import { createSendLinks } from '../../src/lib/email-resend';
import { handleResend, type ResendEnv } from '../../src/lib/resend-handler';
import { checkDownloads } from './support/downloads';
import { FIXTURE_FILES } from './support/constants';
import {
  buy, downloadLinks, emailsTo, freshIp, isMock, json, licenceFor, makeEvent, mockGet, mockIssues, mockPost, mockStripe, mockStripeRequests, postWebhook,
  skuOf, sql, stack, uniq, worker,
} from './support/helpers';

const post = (base: string, path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}${path}`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json', 'cf-connecting-ip': freshIp(), ...headers }, body: JSON.stringify(body) });

// ---------------------------------------------------------------- invoice request

describe('invoice request', () => {
  const request = (over: Record<string, unknown> = {}) => ({
    sku: skuOf('package').sku, performances: 3, school: uniq('Invoice School '), contactName: 'Pat Teacher',
    email: `${uniq('inv')}@school.test`, state: 'vic', howHeard: 'email', 'cf-turnstile-response': 'XXXX.DUMMY.TOKEN.XXXX', ...over,
  });

  async function invoiceFor(email: string) {
    const stripe = await mockStripe();
    const customer = stripe.customers.find((c: any) => c.email === email);
    return { stripe, customer, invoice: stripe.invoices.find((i: any) => i.customer === customer?.id) };
  }

  it('POST gives a draft invoice with catalogue prices; invoice.paid fulfils the order', async () => {
    if (!isMock()) return;
    const pkg = skuOf('package');
    const lic = skuOf('licence');
    const body = request();
    const res = await post(stack().main.url, '/api/invoice-request', body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    const { stripe, customer, invoice } = await invoiceFor(body.email);
    expect(customer).toMatchObject({ email: body.email, name: body.school });
    expect(invoice).toMatchObject({ status: 'draft', collection_method: 'send_invoice', auto_advance: 'false' }); // owner reviews and sends it
    expect(stripe.invoiceItems.filter((i: any) => i.invoice === invoice.id).map((i: any) => [Number(i.quantity), Number(i.unit_amount_decimal)]))
      .toEqual([[1, pkg.unitAmount], [1, lic.unitAmount]]);
    const sent = (await mockStripeRequests()).filter((r) => r.path.startsWith(`/v1/invoices/${invoice.id}/`));
    expect(sent).toEqual([]); // not finalised or sent: autoSend is off

    const order = sql('SELECT * FROM orders WHERE stripe_invoice_id = ?', invoice.id)[0];
    expect(order).toMatchObject({ status: 'pending', customer_email: body.email, school_name: body.school, performances: 3, amount_total: pkg.unitAmount + lic.unitAmount });
    expect(order.stripe_session_id).toMatch(/^invreq_/);

    // Owner is told, with a dashboard link; the requester gets an acknowledgement.
    const owner = (await emailsTo(stack().secrets.ownerEmail, body.school))[0];
    expect(owner.subject).toContain(body.school);
    expect(owner.replyTo).toBe(body.email);
    expect(owner.text).toContain(`https://dashboard.stripe.com/test/invoices/${invoice.id}`);
    expect((await emailsTo(body.email)).map((e) => e.subject)).toEqual([expect.stringContaining('invoice request')]);
    // Turnstile was checked against its verify endpoint (the mock) with the always-pass secret.
    const ts = await mockGet<any[]>('/__mock/requests?service=turnstile');
    expect(ts.at(-1).body.secret.startsWith('1x')).toBe(true);

    // Payment arrives: same fulfilment as a paid checkout.
    const paidInvoice = {
      ...invoice, status: 'paid', amount_paid: order.amount_total, currency: 'aud', customer_email: body.email,
      payments: { data: [{ payment: { type: 'payment_intent', payment_intent: `pi_test_${uniq('')}` } }] },
    };
    expect((await postWebhook(makeEvent('invoice.paid', paidInvoice))).status).toBe(200);
    const done = sql('SELECT * FROM orders WHERE id = ?', order.id)[0];
    expect(done.status).toBe('fulfilled');
    expect(licenceFor(order.id)).toMatchObject([{ school_name: body.school, performances: 3 }]);
    const buyerMail = (await emailsTo(body.email)).find((e) => e.subject.startsWith('Your EPmusic order'))!;
    expect(buyerMail).toBeTruthy();
    const links = downloadLinks(buyerMail);
    await checkDownloads(pkg.sku, links, Buffer.from(buyerMail.attachments[0].content, 'base64'));
    // Replay: nothing is sent twice.
    expect((await postWebhook(makeEvent('invoice.paid', paidInvoice))).status).toBe(200);
    expect((await emailsTo(body.email)).filter((e) => e.subject.startsWith('Your EPmusic order'))).toHaveLength(1);
  });

  it('C-19: a school quoting its licence number gets a bank-transfer invoice; "Mark as paid" in Stripe amends the licence and sends everything', async () => {
    if (!isMock()) return;
    // The school bought a package earlier and now wants more performances.
    const first = await buy({ sku: skuOf('package').sku });
    const original = licenceFor(first.order.id)[0];
    const lic = skuOf('licence');
    const body = request({
      sku: lic.sku, performances: 2, school: first.school, email: first.email, licenceNumber: original.licence_number,
      performanceDates: '3 and 4 June', performanceVenue: 'The school hall',
    });
    delete (body as any).payment; // there is no payment choice any more
    const res = await post(stack().main.url, '/api/invoice-request', body);
    expect(res.status).toBe(200);

    const { stripe, invoice } = await invoiceFor(first.email);
    // Bank transfer only: a send-invoice with the due days, the licence number as a field, and no card/online payment list.
    expect(invoice).toMatchObject({ status: 'draft', collection_method: 'send_invoice', days_until_due: '14', auto_advance: 'false' });
    expect(invoice.payment_settings).toBeUndefined();
    expect(invoice.metadata).toMatchObject({ source: 'invoice-request', payment: 'bank', licenceNumber: original.licence_number });
    expect(invoice.custom_fields.map((f: any) => [f.name, f.value])).toContainEqual(['Existing licence number', original.licence_number]);
    expect(stripe.invoiceItems.filter((i: any) => i.invoice === invoice.id).map((i: any) => [Number(i.quantity), Number(i.unit_amount_decimal)]))
      .toEqual([[2, lic.unitAmount]]);
    // No bank details are in Site settings yet: the invoice carries none and Elisa is told plainly.
    expect(invoice.footer).toBe('No GST has been charged.');
    const owner = (await emailsTo(stack().secrets.ownerEmail, first.school)).find((e) => e.subject.startsWith('Invoice request'))!;
    expect(owner.text).toContain('Payment: Bank transfer');
    expect(owner.text).toContain(`Existing licence number: ${original.licence_number}`);
    expect(owner.text).toContain('The bank details are missing from this invoice.');
    expect(owner.text).toContain('Site settings > Business details on invoices');
    expect(owner.text).toContain('Mark as paid');
    expect(owner.text).toContain(`https://dashboard.stripe.com/test/invoices/${invoice.id}`);

    // The money arrives and Elisa presses "Mark as paid": invoice.paid, paid out of band (no payment intent, nothing charged by Stripe).
    const order = sql('SELECT * FROM orders WHERE stripe_invoice_id = ?', invoice.id)[0];
    const outOfBand = {
      ...invoice, status: 'paid', amount_paid: 0, amount_paid_off_stripe: order.amount_total, total: order.amount_total, currency: 'aud',
      customer_email: first.email, payments: { data: [{ payment: { type: 'payment_record', payment_record: `pr_${uniq('')}` } }] },
    };
    expect((await postWebhook(makeEvent('invoice.paid', outOfBand))).status).toBe(200);
    const done = sql('SELECT * FROM orders WHERE id = ?', order.id)[0];
    expect(done).toMatchObject({ status: 'fulfilled', amount_total: lic.unitAmount * 2, stripe_payment_intent_id: null, performances: 2 });
    expect(licenceFor(order.id)).toMatchObject([{ school_name: first.school, performances: 2, amends_licence_number: original.licence_number }]);
    const buyerMail = (await emailsTo(first.email)).find((e) => e.subject.startsWith('Your EPmusic order') && e.text.includes(licenceFor(order.id)[0].licence_number))!;
    expect(buyerMail).toBeTruthy();
    expect(buyerMail.attachments).toHaveLength(2);
    expect(buyerMail.attachments[0].filename).toBe(`${licenceFor(order.id)[0].licence_number}.pdf`);
    expect(buyerMail.attachments[1].filename).toMatch(/^EPmusic-receipt-/);
    expect(downloadLinks(buyerMail).some((l) => l.label === `${licenceFor(order.id)[0].licence_number}.pdf`)).toBe(true);
    const ownerPaid = (await emailsTo(stack().secrets.ownerEmail)).find((e) => e.subject.includes(order.id))!;
    expect(ownerPaid.text).toContain(`${(lic.unitAmount * 2 / 100).toFixed(2)}`);
    // Replay: nothing is sent or issued twice.
    expect((await postWebhook(makeEvent('invoice.paid', outOfBand))).status).toBe(200);
    expect(licenceFor(order.id)).toHaveLength(1);
    expect((await emailsTo(first.email)).filter((e) => e.text.includes(licenceFor(order.id)[0].licence_number))).toHaveLength(1);
  });

  it('invoice.voided on another request marks that order failed, and its links never work', async () => {
    if (!isMock()) return;
    const body = request({ sku: skuOf('choreography').sku, performances: undefined });
    expect((await post(stack().main.url, '/api/invoice-request', body)).status).toBe(200);
    const { invoice } = await invoiceFor(body.email);
    const order = sql('SELECT * FROM orders WHERE stripe_invoice_id = ?', invoice.id)[0];
    expect((await postWebhook(makeEvent('invoice.voided', { ...invoice, status: 'void' }))).status).toBe(200);
    expect(sql('SELECT status FROM orders WHERE id = ?', order.id)[0].status).toBe('failed');
    expect((await emailsTo(body.email)).filter((e) => e.subject.startsWith('Your EPmusic order'))).toHaveLength(0);
    expect(licenceFor(order.id)).toHaveLength(0);
  });

  it('is refused when Turnstile fails, with nothing created in Stripe', async () => {
    const before = (await mockStripeRequests()).length;
    const body = request();
    const res = await post(stack().restricted.url, '/api/invoice-request', body);
    // The restricted Worker also has a live-looking Stripe key, so it refuses on configuration first (500).
    expect([400, 500]).toContain(res.status);
    expect((await mockStripeRequests()).length).toBe(before);
  });

  it('limits a requester to three per hour and rejects bad input', async () => {
    if (!isMock()) return;
    const email = `${uniq('limit')}@school.test`;
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await post(stack().main.url, '/api/invoice-request', request({ email }))).status);
    expect(statuses).toEqual([200, 200, 200, 429]);
    expect((await post(stack().main.url, '/api/invoice-request', request({ email: 'not-an-email' }))).status).toBe(400);
    expect((await post(stack().main.url, '/api/invoice-request', request({ sku: 'nope' }))).status).toBe(400);
    expect((await post(stack().main.url, '/api/invoice-request', request({ 'cf-turnstile-response': '' }))).status).toBe(400);
  });
});

// ---------------------------------------------------------------- contact form

describe('contact form', () => {
  const message = (over: Record<string, unknown> = {}) => ({
    name: 'Sam Parent', email: `${uniq('contact')}@school.test`, subject: uniq('Question '), message: 'Do you offer a perusal copy?',
    'cf-turnstile-response': 'XXXX.DUMMY.TOKEN.XXXX', ...over,
  });

  it('a post emails the owner with the sender as reply-to', async () => {
    if (!isMock()) return;
    const m = message({ school: 'Sunny PS', performances: '3' });
    const res = await post(stack().main.url, '/api/contact', m, { accept: 'application/json' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const mail = (await emailsTo(stack().secrets.ownerEmail, m.subject))[0];
    expect(mail.subject).toBe(`Website enquiry: ${m.subject}`);
    expect(mail.replyTo).toBe(m.email);
    for (const v of ['Sam Parent', 'Sunny PS', m.email, 'Do you offer a perusal copy?']) expect(mail.text).toContain(v);
  });

  it('a no-JS form post redirects back with ?sent=1 (same-origin referrer)', async () => {
    if (!isMock()) return;
    const m = message();
    const res = await fetch(`${stack().main.url}/api/contact`, {
      method: 'POST', redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: stack().main.url, referer: `${stack().main.url}/contact-8?x=1`, 'cf-connecting-ip': freshIp() },
      body: new URLSearchParams(m as Record<string, string>),
    });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/contact-8?sent=1');
    expect(await emailsTo(stack().secrets.ownerEmail, m.subject)).toHaveLength(1);
  });

  it('a Turnstile failure is refused (400) and no email is sent; a no-JS post goes to ?error=1', async () => {
    const m = message();
    const res = await post(stack().restricted.url, '/api/contact', m, { accept: 'application/json' });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ ok: false });
    const form = await fetch(`${stack().restricted.url}/api/contact`, {
      method: 'POST', redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: stack().restricted.url, referer: `${stack().restricted.url}/contact-8`, 'cf-connecting-ip': freshIp() },
      body: new URLSearchParams(m as Record<string, string>),
    });
    expect(form.status).toBe(303);
    expect(form.headers.get('location')).toBe('/contact-8?error=1');
    if (isMock()) expect(await emailsTo(stack().secrets.ownerEmail, m.subject)).toHaveLength(0);
  });

  it('honeypot posts look successful but send nothing; the fourth message from one address in an hour is limited', async () => {
    if (!isMock()) return;
    const bot = message({ website: 'http://spam.test' });
    expect((await post(stack().main.url, '/api/contact', bot, { accept: 'application/json' })).status).toBe(200);
    expect(await emailsTo(stack().secrets.ownerEmail, bot.subject)).toHaveLength(0);
    const email = `${uniq('rate')}@school.test`;
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await post(stack().main.url, '/api/contact', message({ email }), { accept: 'application/json' })).status);
    expect(statuses).toEqual([200, 200, 200, 429]);
    expect((await post(stack().main.url, '/api/contact', message({ message: '' }), { accept: 'application/json' })).status).toBe(400);
  });
});

// ---------------------------------------------------------------- site report (C-13)

describe('site report', () => {
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('fake png body for the integration test')]);
  const fields = (over: Record<string, string> = {}) => ({
    type: 'design', message: uniq('Spacing looks off '), page: '/musicals', name: 'Elisa', viewport: '390x844', 'cf-turnstile-response': 'XXXX.DUMMY.TOKEN.XXXX', ...over,
  });
  const report = (base: string, f: Record<string, string>, shot?: { bytes: Buffer; name: string; type: string }, ip = freshIp()) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(f)) fd.set(k, v);
    if (shot) fd.set('screenshot', new Blob([new Uint8Array(shot.bytes)], { type: shot.type }), shot.name);
    return fetch(`${base}/api/report`, { method: 'POST', redirect: 'manual', headers: { 'cf-connecting-ip': ip, origin: base }, body: fd }); // browsers send Origin; Astro's checkOrigin refuses a form post without it (403)
  };
  const issueFor = async (needle: string) => (await mockIssues()).find((i) => i.body.includes(needle));

  it('files an issue with a private screenshot link, emails the owner and stores a row', async () => {
    if (!isMock()) return;
    const f = fields();
    const res = await report(stack().main.url, f, { bytes: PNG, name: 'Home page (mobile).png', type: 'image/png' });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-robots-tag')).toBe('noindex');
    const j = await res.json() as { ok: boolean; filed: boolean; emailed: boolean; id: string };
    expect(j).toMatchObject({ ok: true, filed: true, emailed: true });

    const issue = await issueFor(f.message);
    expect(issue).toMatchObject({ owner: 'rdaswav', repo: 'epmusic', title: `[design] ${f.message.slice(0, 70)}`.trim(), labels: ['from-elisa', 'design', 'status:received'] });
    expect(issue.authorization).toBe('Bearer gh_test_integration');
    for (const v of ['`/musicals`', '`390x844`', '`Elisa`', j.id]) expect(issue.body).toContain(v);
    expect(issue.body).not.toContain(stack().secrets.ownerEmail);
    expect(issue.body).not.toContain('gh_test_integration');
    expect(issue.body).not.toContain(`reports/${j.id}`);

    const mail = (await emailsTo(stack().secrets.ownerEmail, f.message))[0];
    expect(mail.subject).toBe('Site report: design');
    expect(mail.text).toContain(`https://github.com/rdaswav/epmusic/issues/${issue.number}`);

    const row = sql('SELECT * FROM reports WHERE id = ?', j.id)[0];
    expect(row).toMatchObject({ type: 'design', page: '/musicals', viewport: '390x844', name: 'Elisa', screenshot_key: `reports/${j.id}/Home_page_mobile.png`, issue_url: `https://github.com/rdaswav/epmusic/issues/${issue.number}` });

    // The signed link in the issue serves the private object; a changed token does not.
    const link = /\]\((http[^)]+\/dl\/[^)]+)\)/.exec(issue.body)![1];
    expect(mail.text).toContain(link);
    const dl = await fetch(link);
    expect(dl.status).toBe(200);
    expect(dl.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await dl.arrayBuffer())).toEqual(PNG);
    expect((await fetch(`${link.slice(0, -2)}${link.endsWith('AA') ? 'BB' : 'AA'}`)).status).toBe(403);
  });

  it('a disguised file is refused (400): nothing is stored, filed or emailed', async () => {
    const f = fields();
    const res = await report(stack().main.url, f, { bytes: Buffer.from('<html><script>alert(1)</script></html>'), name: 'x.png', type: 'image/png' });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ ok: false });
    if (!isMock()) return;
    expect(await issueFor(f.message)).toBeUndefined();
    expect(await emailsTo(stack().secrets.ownerEmail, f.message)).toHaveLength(0);
    expect(sql('SELECT COUNT(*) n FROM reports WHERE message = ?', f.message)[0].n).toBe(0);
  });

  it('a GitHub error still stores and emails, and the answer says it was not filed', async () => {
    if (!isMock()) return;
    await mockPost('/__mock/github-fail', { status: 500, times: 1 });
    const f = fields({ type: 'broken' });
    const res = await report(stack().main.url, f);
    expect(res.status).toBe(200);
    const j = await res.json() as { filed: boolean; emailed: boolean; message: string; id: string };
    expect(j).toMatchObject({ ok: true, filed: false, emailed: true });
    expect(j.message).toMatch(/not filed as an issue/);
    expect(await issueFor(f.message)).toBeUndefined();
    expect((await emailsTo(stack().secrets.ownerEmail, f.message))[0].subject).toBe('Site report: broken');
    expect(sql('SELECT issue_url FROM reports WHERE id = ?', j.id)[0].issue_url).toBeNull();
  });

  it('a Turnstile failure is refused (400) with nothing filed', async () => {
    const f = fields();
    const res = await report(stack().restricted.url, f);
    expect(res.status).toBe(400);
    if (isMock()) expect(await issueFor(f.message)).toBeUndefined();
  });

  it('invalid fields give 400; the sixth report from one address in an hour gives 429', async () => {
    if (!isMock()) return;
    expect((await report(stack().main.url, fields({ type: 'nope' }))).status).toBe(400);
    expect((await report(stack().main.url, fields({ message: '' }))).status).toBe(400);
    expect((await fetch(`${stack().main.url}/api/report`)).status).toBe(405);
    expect((await fetch(`${stack().main.url}/api/report`, { method: 'POST', body: new FormData() })).status).toBe(403); // no Origin: refused by Astro before the handler
    const ip = freshIp();
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await report(stack().main.url, fields(), undefined, ip)).status);
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
  });
});

// ---------------------------------------------------------------- admin resend

describe('admin resend', () => {
  it('without an Access JWT the route answers 401; with a malformed one, 403', async () => {
    const body = { orderId: 'whatever' };
    const none = await post(stack().main.url, '/api/admin/resend', body, { origin: stack().main.url });
    expect(none.status).toBe(401);
    const bad = await post(stack().main.url, '/api/admin/resend', body, { origin: stack().main.url, 'cf-access-jwt-assertion': 'not-a-jwt' });
    expect(bad.status).toBe(403);
    expect((await fetch(`${stack().main.url}/api/admin/resend`)).status).toBe(405);
  });

  // The route never accepts an injected verifier (a bypass must not exist in production), and a real Access JWT
  // needs the team's JWKS from cloudflareaccess.com. So the verified path runs at handler level here, but against
  // the Worker's own persisted D1 and R2 and its secrets (.dev.vars), and the fresh links are then fetched from
  // the running Worker. The admin-JWT verification itself is covered by tests/unit/download.test.ts.
  describe('with an injected verifier (handler level, real data)', () => {
    let env: ResendEnv & { DELIVERABLES: unknown };
    let dispose: () => Promise<void>;
    beforeAll(async () => {
      const proxy = await getPlatformProxy({ configPath: join(stack().main.dir, 'wrangler.json'), persist: { path: join(stack().main.persist, 'v3') } });
      env = proxy.env as unknown as typeof env;
      dispose = proxy.dispose;
    }, 60_000);
    afterAll(async () => { await dispose?.(); });

    const fixtureCatalogue = (): Catalogue => {
      const cat = JSON.parse(readFileSync(new URL('../../src/generated/catalogue.json', import.meta.url), 'utf8')) as Catalogue;
      for (const p of Object.values(cat.products)) p.files = [...FIXTURE_FILES];
      return cat;
    };
    const asAdmin = async () => ({ subject: 'admin@epmusic.test', email: 'admin@epmusic.test', claims: {} });
    const call = (body: unknown) => handleResend(
      new Request('http://worker.test/api/admin/resend', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      env, { verifyAccess: asAdmin, sendLinks: createSendLinks({ catalogue: fixtureCatalogue() }), catalogue: fixtureCatalogue() },
    );

    it('issues fresh links that work, emails them to the buyer or a new address, and refuses a refunded order', async () => {
      if (!isMock()) return;
      const b = await buy({ sku: skuOf('package').sku });
      const before = (await emailsTo(b.email)).length;

      const res = await call({ orderId: b.order.id });
      expect(res.status).toBe(200);
      const out = await res.json() as { links: { label: string; url: string }[]; sent: boolean; to: string };
      expect(out).toMatchObject({ sent: true, to: b.email });
      expect(out.links.length).toBe(FIXTURE_FILES.length + 1);
      const mails = await emailsTo(b.email);
      expect(mails).toHaveLength(before + 1);
      const fresh = mails.at(-1)!;
      expect(fresh.subject).toContain('download links');
      expect(fresh.attachments).toHaveLength(1);
      const links = downloadLinks(fresh);
      expect(links).toHaveLength(FIXTURE_FILES.length + 1);
      await checkDownloads(skuOf('package').sku, links, Buffer.from(fresh.attachments[0].content, 'base64'));

      // To another address (the school changed contact).
      const other = `${uniq('new')}@school.test`;
      expect((await call({ orderId: b.order.id, newEmail: other })).status).toBe(200);
      expect(await emailsTo(other)).toHaveLength(1);

      // Refunded orders are not re-issued.
      await postWebhook(makeEvent('charge.refunded', { id: 'ch_x', object: 'charge', payment_intent: b.order.stripe_payment_intent_id, amount: b.order.amount_total, amount_refunded: b.order.amount_total, refunded: true }));
      expect((await call({ orderId: b.order.id })).status).toBe(409);
      expect((await call({ orderId: 'does-not-exist' })).status).toBe(404);
    });
  });
});

// ---------------------------------------------------------------- live key refusal

describe('live-looking Stripe key', () => {
  it('refuses checkout (500) and never contacts Stripe, even though STRIPE_API_BASE is set', async () => {
    const before = (await mockStripeRequests()).length;
    const res = await fetch(`${stack().restricted.url}/api/checkout`, { method: 'POST', ...json({ sku: skuOf('package').sku }) });
    expect(res.status).toBe(500);
    expect(await res.text()).toBe('Checkout is not available right now.');
    expect((await mockStripeRequests()).length).toBe(before);
    expect(sql('SELECT COUNT(*) n FROM orders WHERE stripe_session_id LIKE ?', 'cs_live%')[0].n).toBe(0);
  });

  it('refuses webhooks and invoice requests too, without contacting Stripe or Turnstile', async () => {
    const before = (await mockStripeRequests()).length;
    const turnstileBefore = (await mockGet<any[]>('/__mock/requests?service=turnstile')).length;
    const hook = await postWebhook(makeEvent('checkout.session.completed', { id: 'cs_test_x' }), { base: stack().restricted.url });
    expect(hook.status).toBe(500);
    const inv = await post(stack().restricted.url, '/api/invoice-request', { sku: skuOf('package').sku });
    expect(inv.status).toBe(500);
    expect((await mockStripeRequests()).length).toBe(before);
    expect((await mockGet<any[]>('/__mock/requests?service=turnstile')).length).toBe(turnstileBefore);
  });
});

void worker;
