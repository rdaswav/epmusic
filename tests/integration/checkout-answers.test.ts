// C-17: the questions asked on the buy page, end to end on the mock stack: POST /api/checkout, the Stripe session
// the Worker builds, the signed webhook, the order, the licence PDF and the two emails.
import { describe, expect, it } from 'vitest';
import { pdfText } from '../unit/helpers/pdf-text';
import {
  buy, buyerAnswers, completedEvent, downloadLinks, emailsTo, freshIp, isMock, json, mockStripe, mockStripeRequests, orderBySession,
  postWebhook, skuOf, sql, stack, startCheckout, uniq, worker,
} from './support/helpers';

const stripeSessions = async () => (isMock() ? (await mockStripe()).sessions.length : 0);
const pdfOf = (mail: { attachments: { content: string }[] }) =>
  pdfText(new Uint8Array(Buffer.from(mail.attachments[0].content, 'base64'))).replace(/\s+/g, ' ');

describe('the checkout questions (C-17)', () => {
  it('a package with every answer: the contact address is Stripe\'s customer_email, answers are on the order, the licence and both emails', async () => {
    const pkg = skuOf('package');
    const email = `${uniq('contact')}@school.test`;
    const school = uniq('St Answers ');
    const answers = {
      school, contactName: 'Pat Smith', email, state: 'nsw', howHeard: 'other', howHeardOther: 'A friend at a conference',
      performanceDates: '12 and 13 June', performanceVenue: 'The school hall',
    };
    const co = await startCheckout({ sku: pkg.sku, performances: 3, ...answers });
    expect(co.res.status).toBe(200);
    if (isMock()) {
      const p = co.session._params;
      expect(p.customer_email).toBe(email); // Stripe emails its receipt there and shows the field fixed
      expect(p.custom_fields).toBeUndefined(); // the form replaced the school, performances, dates and venue fields
      expect(p.metadata).toMatchObject({
        school, contactName: 'Pat Smith', state: 'nsw', howHeard: 'other', howHeardOther: 'A friend at a conference',
        performanceDates: '12 and 13 June', performanceVenue: 'The school hall', performances: '3',
      });
    }
    // The pending order already has the answers (the webhook writes the same values again).
    expect(orderBySession(co.session.id)).toMatchObject({
      status: 'pending', customer_email: email, school_name: school, contact_name: 'Pat Smith', how_heard: 'other',
      how_heard_other: 'A friend at a conference', performance_dates: '12 and 13 June', performance_venue: 'The school hall',
      performance_details: 'Dates: 12 and 13 June. Venue: The school hall',
    });

    // The paid session as Stripe sends it: customer_email is the locked contact address, no custom fields.
    const event = completedEvent(co.session, { email, school });
    expect((await postWebhook(event)).status).toBe(200);
    const order = orderBySession(co.session.id);
    expect(order).toMatchObject({ status: 'fulfilled', customer_email: email, school_name: school, contact_name: 'Pat Smith', how_heard: 'other' });

    const buyer = (await emailsTo(email))[0];
    expect(buyer, 'the licence and links go to the contact person').toBeTruthy();
    expect(buyer.text).toContain('Contact person: Pat Smith');
    expect(buyer.text).toContain('Performance dates: 12 and 13 June');
    expect(buyer.text).not.toContain('A friend at a conference');
    expect(downloadLinks(buyer).length).toBeGreaterThan(0);
    const licenceText = pdfOf(buyer as any);
    expect(licenceText).toContain('DATE/S OF PERFORMANCE/S: 12 and 13 June PERFORMANCE VENUE: The school hall DATE OF ISSUE:');
    expect(licenceText).toContain(school);

    const owner = (await emailsTo(stack().secrets.ownerEmail, order.id))[0];
    for (const line of [
      `School: ${school}`, 'Contact person: Pat Smith', `Buyer email: ${email}`, 'How they heard about us: Other: A friend at a conference',
      'Performances: 3', 'Performance dates: 12 and 13 June', 'Performance venue: The school hall',
    ]) expect(owner.text).toContain(line);
  });

  it('a package without dates and venue: the licence leaves both lines blank, the emails show neither', async () => {
    const b = await buy({ sku: skuOf('package').sku, howHeard: 'social' });
    expect(b.webhook.status).toBe(200);
    expect(b.order).toMatchObject({ status: 'fulfilled', how_heard: 'social', performance_dates: null, performance_venue: null, performance_details: null });
    expect(pdfOf(b.buyerEmail as any)).toContain('DATE/S OF PERFORMANCE/S: PERFORMANCE VENUE: DATE OF ISSUE:');
    for (const mail of [b.buyerEmail!, b.ownerEmail!]) {
      expect(mail.text).not.toContain('Performance dates');
      expect(mail.text).not.toContain('Performance venue');
    }
    expect(b.ownerEmail!.text).toContain('How they heard about us: Facebook or Instagram');
    expect(b.ownerEmail!.text).toContain('Contact person: Pat Teacher');
  });

  it('only the venue given: the dates line stays blank', async () => {
    const b = await buy({ sku: skuOf('package').sku, performanceVenue: 'Town hall' });
    expect(pdfOf(b.buyerEmail as any)).toContain('DATE/S OF PERFORMANCE/S: PERFORMANCE VENUE: Town hall DATE OF ISSUE:');
  });

  it('a choreography purchase with the reduced form: no performances, dates or venue anywhere', async () => {
    const choreo = skuOf('choreography');
    const co = await startCheckout({ sku: choreo.sku, performances: 5, performanceDates: 'ignored', performanceVenue: 'ignored', howHeardOther: 'ignored', howHeard: 'school' });
    expect(co.res.status).toBe(200);
    if (isMock()) {
      const md = co.session._params.metadata;
      expect(md.howHeard).toBe('school');
      for (const k of ['performanceDates', 'performanceVenue', 'howHeardOther']) expect(md[k]).toBeUndefined();
      expect(md.performances).toBe('1');
    }
    const b = await buy({ sku: choreo.sku, howHeard: 'email' });
    expect(b.order).toMatchObject({ status: 'fulfilled', how_heard: 'email', performance_dates: null, performance_venue: null });
    expect(b.order.licence_number).toBeNull();
    expect(b.ownerEmail!.text).toContain('How they heard about us: An email from EPmusic');
    expect(b.ownerEmail!.text).not.toContain('Performance venue');
  });

  it('a tampered howHeard is refused (400 with a message for that field) and Stripe is not called', async () => {
    const before = await stripeSessions();
    const requests = isMock() ? (await mockStripeRequests()).length : 0;
    const orders = sql('SELECT COUNT(*) n FROM orders')[0].n;
    for (const howHeard of ['bing', 'GOOGLE', '__proto__', '']) {
      const res = await worker('/api/checkout', json({ ...buyerAnswers(), sku: skuOf('package').sku, howHeard }));
      expect(res.status).toBe(400);
      expect(Object.keys((await res.json()).errors)).toEqual(['howHeard']);
    }
    expect(await stripeSessions()).toBe(before);
    if (isMock()) expect((await mockStripeRequests()).length).toBe(requests);
    expect(sql('SELECT COUNT(*) n FROM orders')[0].n).toBe(orders);
  });

  it('missing required fields are refused before Stripe is called, one message per field', async () => {
    const before = isMock() ? (await mockStripeRequests()).length : 0;
    const res = await worker('/api/checkout', json({ sku: skuOf('package').sku }));
    expect(res.status).toBe(400);
    const { errors } = await res.json();
    expect(Object.keys(errors)).toEqual(['school', 'contactName', 'email', 'state', 'howHeard']);
    for (const m of Object.values(errors)) expect(String(m)).toMatch(/^Please .+\.$/);
    // "Other" without its text, a bad email, too-long answers.
    const other = await worker('/api/checkout', json({ ...buyerAnswers(), sku: skuOf('package').sku, howHeard: 'other' }));
    expect(Object.keys((await other.json()).errors)).toEqual(['howHeardOther']);
    const bad = await worker('/api/checkout', json({ ...buyerAnswers({ email: 'nope', school: 'x'.repeat(121) }), sku: skuOf('package').sku, performanceVenue: 'v'.repeat(201) }));
    expect(Object.keys((await bad.json()).errors)).toEqual(['school', 'email', 'performanceVenue']);
    if (isMock()) expect((await mockStripeRequests()).length).toBe(before);
  });

  it('a plain form post (no script) gets the redirect on success and plain text lines on failure', async () => {
    // A browser always sends Origin on a form post (Astro refuses a cross-site one).
    const headers = { origin: stack().main.url };
    const ok = await worker('/api/checkout', { method: 'POST', headers, body: new URLSearchParams({ sku: skuOf('package').sku, ...buyerAnswers() } as Record<string, string>) });
    expect(ok.status).toBe(303);
    expect(ok.headers.get('location')).toMatch(/cs_test_/);
    const bad = await worker('/api/checkout', { method: 'POST', headers, body: new URLSearchParams({ sku: skuOf('package').sku }) });
    expect(bad.status).toBe(400);
    expect(bad.headers.get('content-type')).toContain('text/plain');
  });

  it('an order made before the questions existed (school as a Stripe field) still fulfils, with the old combined dates and venue', async () => {
    if (!isMock()) return;
    const pkg = skuOf('package');
    const co = await startCheckout({ sku: pkg.sku });
    // Strip the answers from the session, as a session made before C-17 would be.
    const session = { ...co.session, metadata: { sku: pkg.sku, performances: '2', includedPerformances: '2', orderId: co.session.metadata.orderId }, customer_email: null };
    const email = `${uniq('old')}@school.test`;
    const school = uniq('Old School ');
    const event = completedEvent(session, { email, school, legacyFields: true, datesAndVenue: '3 June, the hall' });
    expect((await postWebhook(event)).status).toBe(200);
    const order = orderBySession(co.session.id);
    expect(order).toMatchObject({ status: 'fulfilled', customer_email: email, school_name: school, performance_details: '3 June, the hall' });
    expect(pdfOf((await emailsTo(email))[0] as any)).toContain('DATE/S OF PERFORMANCE/S: PERFORMANCE VENUE: 3 June, the hall DATE OF ISSUE:');
  });

  it('the invoice request asks the same questions and stores them on its order', async () => {
    if (!isMock()) return;
    const email = `${uniq('inv')}@school.test`;
    const body = {
      sku: skuOf('package').sku, school: uniq('Invoice School '), contactName: 'Pat Teacher', email, state: 'nsw', howHeard: 'other',
      howHeardOther: 'Newsletter', performanceDates: '3 June', performanceVenue: 'The hall', 'cf-turnstile-response': 'XXXX.DUMMY.TOKEN.XXXX',
    };
    const send = (b: unknown) => fetch(`${stack().main.url}/api/invoice-request`, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': freshIp() }, body: JSON.stringify(b) });
    const missing = await send({ ...body, howHeard: undefined });
    expect(missing.status).toBe(400);
    expect(await missing.text()).toBe('Please choose how you heard about us.');
    expect((await send(body)).status).toBe(200);
    const order = sql('SELECT * FROM orders WHERE customer_email = ?', email)[0];
    expect(order).toMatchObject({
      contact_name: 'Pat Teacher', how_heard: 'other', how_heard_other: 'Newsletter', performance_dates: '3 June', performance_venue: 'The hall',
    });
    const owner = (await emailsTo(stack().secrets.ownerEmail, body.school))[0];
    expect(owner.text).toContain('How they heard about us: Other: Newsletter');
    expect(owner.text).toContain('Performance dates: 3 June');
    expect(owner.text).toContain('Performance venue: The hall');
  });
});
