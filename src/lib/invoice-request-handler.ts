// HTTP layer for /api/invoice-request (C-08; bank transfer only since C-19). Order of operations:
//   1. config check (test-mode Stripe key, Turnstile secret)   -> 500
//   2. read body, verify Turnstile                             -> 400 (no Stripe, no DB)
//   3. validate like checkout                                  -> 400
//   4. abuse guard (per email or IP per hour, D1)              -> 429
//   5. pending order (id invreq_<uuid>), Stripe customer, DRAFT invoice + items
//   6. owner email (details + dashboard link), requester acknowledgement
// The draft is NOT finalised or sent unless settings.invoiceRequest.autoSend is
// true: Elisa reviews it and clicks "Send invoice" in Stripe, so a spammer can
// never make Stripe email a stranger.
import type Stripe from 'stripe';
import { createStripe, turnstileUrl } from './test-overrides';
import { getCatalogue, type Catalogue } from './catalogue';
import { assertKeyAllowed, CheckoutFieldErrors, CheckoutInputError } from './checkout';
import { readBody } from './checkout-handler';
import {
  countInvoiceRequests, createPendingOrder, markOrderFailed, recordInvoiceRequest, setOrderInvoiceId,
  type D1Database,
} from './db';
import {
  emailSettingsOf, fill, formatAud, renderBlocks, sendEmail, wording,
  type Block, type EmailEnv,
} from './email';
import {
  autoSendOf, bankDetailsOf, buildInvoiceRequest, INVOICE_OWNER_LABELS as O, invoiceWording, InvoiceInputError, MAX_REQUESTS_PER_HOUR,
  ORDER_ID_PREFIX, sha256Hex, type BuiltInvoiceRequest,
} from './invoice-request';

import { formText, howHeardText, stateOptionLabel } from './checkout-form';
import { TURNSTILE_VERIFY_URL, verifyTurnstile } from './turnstile';

export { TURNSTILE_VERIFY_URL, verifyTurnstile } from './turnstile';

export interface InvoiceRequestEnv extends EmailEnv {
  DB: D1Database;
  STRIPE_SECRET_KEY?: string;
  STRIPE_LIVE_ALLOWED?: string;
  TURNSTILE_SECRET_KEY?: string;
  OWNER_EMAIL?: string;
  SITE_URL?: string;
  /** Test-only overrides, guarded in test-overrides.ts. */
  STRIPE_API_BASE?: string;
  TURNSTILE_VERIFY_URL?: string;
}

export interface InvoiceRequestDeps {
  catalogue?: Catalogue;
  /** One fetch for Stripe, Turnstile and Resend. Tests inject a mock. */
  fetch?: typeof fetch;
}

const text = (body: string, status: number, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', ...headers } });

export const dashboardInvoiceUrl = (invoiceId: string, key: string) =>
  `https://dashboard.stripe.com/${key.startsWith('sk_test_') ? 'test/' : ''}invoices/${invoiceId}`;

function ownerEmail(
  b: BuiltInvoiceRequest, orderId: string, invoiceId: string, dashboardUrl: string, sent: boolean, c: Catalogue,
) {
  const i = b.input;
  const rows: [string, string][] = [[O.school, i.school], [O.contact, i.contactName], [O.email, i.email]];
  if (b.lines) {
    // C-20: a cart: every product, with its performances or chosen musical.
    for (const l of b.lines) {
      rows.push([O.product, l.perusalMusical ? `${l.name} (${l.perusalMusical})` : l.name]);
      if (l.performances) rows.push([O.performances, String(l.performances)]);
    }
  } else {
    rows.push([O.product, b.productName], [O.performances, String(b.performances)]);
  }
  if (b.existingLicenceNumber) rows.push([O.licenceNumber, b.existingLicenceNumber]);
  rows.push([O.state, stateOptionLabel(i.answers.state, formText(c.checkoutForm))]);
  rows.push([O.howHeard, howHeardText(i.answers.howHeard, i.answers.howHeardOther, formText(c.checkoutForm)) ?? '']);
  if (i.answers.performanceDates) rows.push([O.performanceDates, i.answers.performanceDates]);
  if (i.answers.performanceVenue) rows.push([O.performanceVenue, i.answers.performanceVenue]);
  if (!i.answers.performanceDates && !i.answers.performanceVenue && i.datesAndVenue) rows.push([O.datesAndVenue, i.datesAndVenue]);
  rows.push([O.payment, O.bank], [O.total, formatAud(b.amountTotal)], [O.order, orderId]);
  if (i.message) rows.push([O.message, i.message]);
  const blocks: Block[] = [{ t: 'p', text: sent ? O.introSent : O.intro }];
  // C-19: bank details come from Site settings; until Elisa adds them the invoice has none and she is told plainly.
  if (!bankDetailsOf(c.business)) {
    blocks.push({ t: 'p', text: c.business.abn?.trim() ? O.bankMissing : `${O.bankMissing} ${O.abnMissing}` });
  }
  blocks.push({ t: 'kv', rows }, { t: 'p', text: `${O.invoice} (${invoiceId}):` }, { t: 'link', url: dashboardUrl });
  const vars = { product: b.productName, school: i.school };
  return {
    subject: fill(invoiceWording(c.invoiceRequest, 'ownerSubject'), vars),
    ...renderBlocks(blocks),
  };
}

function ackEmail(b: BuiltInvoiceRequest, c: Catalogue) {
  const vars = { product: b.productName, school: b.input.school };
  const { emails } = emailSettingsOf(c);
  const blocks: Block[] = [
    { t: 'p', text: fill(invoiceWording(c.invoiceRequest, 'ackBody'), vars) },
    { t: 'p', text: fill(wording(emails, 'buyerSignoff'), vars) },
  ];
  return { subject: fill(invoiceWording(c.invoiceRequest, 'ackSubject'), vars), ...renderBlocks(blocks) };
}

export async function handleInvoiceRequest(
  request: Request, env: InvoiceRequestEnv, deps: InvoiceRequestDeps = {},
): Promise<Response> {
  if (request.method !== 'POST') return text('Method not allowed', 405, { allow: 'POST' });
  const f = deps.fetch ?? globalThis.fetch;

  let key: string;
  try {
    key = assertKeyAllowed(env.STRIPE_SECRET_KEY, env.STRIPE_LIVE_ALLOWED);
    if (!env.TURNSTILE_SECRET_KEY) throw new Error('TURNSTILE_SECRET_KEY is not set');
  } catch (e) {
    console.error('[invoice-request]', (e as Error).message);
    return text('Invoice requests are not available right now.', 500);
  }

  const wantsJson = (request.headers.get('content-type') ?? '').includes('application/json');
  const catalogue = deps.catalogue ?? getCatalogue();
  let orderId: string | null = null;
  let stripe: Stripe | null = null;
  let invoiceId: string | null = null;
  try {
    const raw = await readBody(request);
    const ip = request.headers.get('cf-connecting-ip');

    const ts = await verifyTurnstile(env.TURNSTILE_SECRET_KEY, raw['cf-turnstile-response'], ip, f, turnstileUrl(env, TURNSTILE_VERIFY_URL));
    if (ts === 'failed') return text('Verification failed. Please try again.', 400);
    if (ts === 'unavailable') return text('Verification is not available right now. Please try again.', 503);

    const id = crypto.randomUUID();
    const built = buildInvoiceRequest(raw, catalogue, { orderId: id });

    // Abuse guard. Hashes only: the table is for counting, not for contact details.
    const emailHash = await sha256Hex(built.input.email);
    const ipHash = await sha256Hex(ip ?? 'unknown');
    const since = new Date(Date.now() - 3600 * 1000).toISOString();
    if ((await countInvoiceRequests(env.DB, emailHash, ipHash, since)) >= MAX_REQUESTS_PER_HOUR) {
      return text('Too many requests. Please try again later.', 429, { 'retry-after': '3600' });
    }
    await recordInvoiceRequest(env.DB, emailHash, ipHash);

    // The order exists before Stripe knows about it; the webhook finds it by metadata.orderId.
    await createPendingOrder(env.DB, {
      id, stripeSessionId: `${ORDER_ID_PREFIX}${id}`, customerEmail: built.input.email,
      schoolName: built.input.school, performances: built.performances,
      performanceDetails: built.input.datesAndVenue,
      contactName: built.input.contactName, howHeard: built.input.answers.howHeard, state: built.input.answers.state,
      howHeardOther: built.input.answers.howHeardOther, performanceDates: built.input.answers.performanceDates,
      performanceVenue: built.input.answers.performanceVenue, items: built.items, amountTotal: built.amountTotal,
      currency: catalogue.currency, existingLicenceNumber: built.existingLicenceNumber,
      // C-14/C-20: the perusal musical (single product or the first perusal line of a cart); each cart line has its own in items.
      perusalMusical: built.perusalMusical ?? null,
    });
    orderId = id;

    stripe = createStripe(key, env, f);
    const idem = (k: string) => ({ idempotencyKey: `${ORDER_ID_PREFIX}${id}_${k}` });

    const found = await stripe.customers.list({ email: built.input.email, limit: 1 });
    const customer = found.data[0]
      ?? await stripe.customers.create(
        { email: built.input.email, name: built.input.school, metadata: { source: 'invoice-request', contactName: built.input.contactName } },
        idem('customer'),
      );

    const draft = await stripe.invoices.create(
      { ...built.invoiceParams, customer: customer.id } as unknown as Stripe.InvoiceCreateParams, idem('invoice'),
    );
    invoiceId = draft.id;
    for (const [n, item] of built.itemParams.entries()) {
      await stripe.invoiceItems.create(
        { ...item, customer: customer.id, invoice: draft.id } as unknown as Stripe.InvoiceItemCreateParams, idem(`item${n}`),
      );
    }
    await setOrderInvoiceId(env.DB, id, draft.id);

    const autoSend = autoSendOf(catalogue.invoiceRequest);
    if (autoSend) {
      await stripe.invoices.finalizeInvoice(draft.id, { auto_advance: false });
      await stripe.invoices.sendInvoice(draft.id);
    }

    // Owner notification is required (without it the request is invisible); the acknowledgement is not.
    const { contactEmail } = emailSettingsOf(catalogue);
    const to = env.OWNER_EMAIL?.trim() || contactEmail;
    const owner = ownerEmail(built, id, draft.id, dashboardInvoiceUrl(draft.id, key), autoSend, catalogue);
    await sendEmail(env, { to, ...owner, replyTo: built.input.email }, { idempotencyKey: `${ORDER_ID_PREFIX}${id}_owner`, fetch: f });
    try {
      await sendEmail(env, { to: built.input.email, ...ackEmail(built, catalogue), replyTo: contactEmail || undefined },
        { idempotencyKey: `${ORDER_ID_PREFIX}${id}_ack`, fetch: f });
    } catch (e) {
      console.error('[invoice-request] acknowledgement email failed', id, (e as Error).message);
    }

    return wantsJson
      ? new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json' } })
      : new Response(null, { status: 303, headers: { location: '/request-invoice?sent=1' } });
  } catch (e) {
    // C-20: a cart's problems come back per field (with codes) to a JSON caller, as on /api/checkout.
    if (e instanceof CheckoutFieldErrors && e.codes && wantsJson) {
      return new Response(JSON.stringify({ error: e.message, errors: e.errors, codes: e.codes }), { status: 400, headers: { 'content-type': 'application/json' } });
    }
    if (e instanceof InvoiceInputError || e instanceof CheckoutInputError) return text(e.message, 400);
    console.error('[invoice-request] failed', orderId, (e as Error).message);
    if (orderId) {
      await markOrderFailed(env.DB, orderId).catch(() => {});
      // Best effort: a half-built draft would only confuse the owner.
      if (stripe && invoiceId) await stripe.invoices.del(invoiceId).catch(() => {});
    }
    return text('Invoice requests are not available right now. Please email us instead.', 500);
  }
}
