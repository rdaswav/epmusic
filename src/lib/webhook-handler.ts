// HTTP layer for /api/webhook (Stripe). Separated from the route so tests can
// pass an env, steps and a fake fetch. Order of operations is load-bearing:
//   1. config check (secret, test-mode key)     -> 500, no DB access
//   2. raw body + signature verification        -> 400 "invalid signature", no DB access
//   3. atomic claim of the event id             -> duplicate: 200, in progress: 409
//   4. handle; on any error release the claim   -> 500 so Stripe retries
import Stripe from 'stripe';
import { createStripe } from './test-overrides';
import { getCatalogue, type Catalogue, type CatalogueProduct } from './catalogue';
import { assertKeyAllowed, DEFAULT_INCLUDED_PERFORMANCES, LICENCE_NUMBER_RE } from './checkout';
import {
  claimEvent, completeEvent, createPendingOrder, getOrderById, getOrderByPaymentIntent, getOrderBySession,
  markOrderFailed, markOrderRefunded, releaseEvent, setOrderInvoiceId, updateOrderDetails,
  type D1Database, type OrderDetails, type OrderItem, type OrderRow,
} from './db';
import { findProduct, fulfilOrder, FulfilmentBusyError, type FulfilmentContext, type FulfilmentStep } from './fulfilment';
import { INVOICE_FIELD_NAMES } from './invoice-request';
import { fulfilmentSteps } from './fulfilment-steps';
import { trackRedemption } from './perusal';
import { perusalEntry } from './links';
import { answersFromMetadata, combinedDetails } from './checkout-form';
import { cartItems, decodeCartMetadata, resolveCart } from './cart';

export interface WebhookEnv {
  DB: D1Database;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_LIVE_ALLOWED?: string;
  /** Test-only, honoured for sk_test_ keys (see test-overrides.ts). */
  STRIPE_API_BASE?: string;
  /** Other bindings (R2, Resend...) are passed through to fulfilment steps. */
  [binding: string]: unknown;
}

export interface WebhookDeps {
  catalogue?: Catalogue;
  /** Defaults to the registered list in fulfilment-steps.ts. */
  steps?: readonly FulfilmentStep[];
  /** Fetch used by the Stripe client handed to steps. Tests inject a mock. */
  fetch?: typeof fetch;
  now?: () => Date;
}

const text = (body: string, status: number, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', ...headers } });
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** One structured line per event. Only ids and outcomes: no email, school or names. */
function logLine(fields: Record<string, unknown>) {
  console.log(JSON.stringify({ src: 'webhook', ...fields }));
}

const idOf = (v: string | { id: string } | null | undefined): string | null =>
  typeof v === 'string' ? v : v && typeof v.id === 'string' ? v.id : null;

const posInt = (v: unknown): number | null => {
  const n = typeof v === 'string' && /^\d{1,4}$/.test(v) ? Number(v) : typeof v === 'number' ? v : NaN;
  return Number.isInteger(n) && n >= 1 ? n : null;
};

/** Normalises a buyer-typed licence number; keeps unrecognised text (trimmed) for the record. */
export function normaliseLicenceNumber(v: string | null | undefined): string | null {
  if (!v) return null;
  const t = v.trim();
  if (!t) return null;
  const n = t.toUpperCase().replace(/[\s–—-]+/g, '-');
  return LICENCE_NUMBER_RE.test(n) ? n : t.slice(0, 64);
}

function customField(s: Stripe.Checkout.Session, key: string): string | null {
  const f = (s.custom_fields ?? []).find((c) => c.key === key);
  const v = f?.text?.value;
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

/**
 * Order details from a checkout session. C-17 sessions carry the buyer's answers in `metadata` (and the contact
 * address as `customer_email`); sessions made before C-17 asked for the school and the dates and venue as Stripe
 * custom fields, so those are read as a fallback. Metadata wins when both exist.
 */
export function detailsFromSession(s: Stripe.Checkout.Session): OrderDetails {
  const md = s.metadata ?? {};
  const a = answersFromMetadata(md);
  return {
    customerEmail: s.customer_details?.email ?? s.customer_email ?? null,
    schoolName: a.school ?? customField(s, 'schoolname'),
    contactName: a.contactName,
    howHeard: a.howHeard,
    state: a.state,
    howHeardOther: a.howHeardOther,
    performanceDates: a.performanceDates,
    performanceVenue: a.performanceVenue,
    performances: posInt(md.performances),
    performanceDetails: combinedDetails(a) ?? customField(s, 'datesandvenue'),
    paymentIntentId: idOf(s.payment_intent),
    invoiceId: idOf(s.invoice),
    amountTotal: s.amount_total,
    currency: s.currency,
    // Metadata was validated by /api/checkout; the custom field is free text.
    existingLicenceNumber: normaliseLicenceNumber(md.licenceNumber ?? customField(s, 'licencenumber')),
  };
}

/** PaymentIntent behind a paid invoice, so charge.refunded can find the order. Null for out-of-band payments. */
async function invoicePaymentIntent(inv: Stripe.Invoice, stripe: Stripe | undefined): Promise<string | null> {
  let payments = inv.payments?.data;
  if (!payments && inv.id && stripe) {
    payments = (await stripe.invoicePayments.list({ invoice: inv.id, status: 'paid' })).data;
  }
  for (const p of payments ?? []) {
    const pi = idOf(p.payment?.payment_intent);
    if (pi) return pi;
  }
  return null;
}

/**
 * What was paid on an invoice. A bank transfer the owner marks "paid" in the Dashboard is paid OUT OF BAND: Stripe
 * charged nothing, so depending on the API version `amount_paid` may be 0 and the money shows as
 * `amount_paid_off_stripe`. Use the larger of the two, and for a paid invoice that shows neither, the invoice total,
 * so the order and the owner email never say "$0" (else null: the amount stored with the request stays).
 */
export function amountPaidOn(inv: Stripe.Invoice): number | null {
  const paid = Math.max(inv.amount_paid ?? 0, inv.amount_paid_off_stripe ?? 0);
  if (paid > 0) return paid;
  // Null keeps the amount stored when the request was made (the catalogue total).
  return inv.status === 'paid' && Number.isInteger(inv.total) && inv.total > 0 ? inv.total : null;
}

/** Order details from a paid invoice created by /api/invoice-request (paid by card or marked paid out of band). */
export async function detailsFromInvoice(inv: Stripe.Invoice, stripe: Stripe | undefined): Promise<OrderDetails> {
  const school = (inv.custom_fields ?? []).find((f) => f.name === INVOICE_FIELD_NAMES.school)?.value?.trim();
  return {
    customerEmail: inv.customer_email,
    schoolName: school || null,
    performances: posInt(inv.metadata?.performances),
    paymentIntentId: await invoicePaymentIntent(inv, stripe),
    invoiceId: inv.id ?? null,
    amountTotal: amountPaidOn(inv),
    currency: inv.currency,
  };
}

/** Same item rules as buildCheckout, from session metadata and the catalogue. */
export function itemsFromMetadata(
  catalogue: Catalogue, product: CatalogueProduct, performances: number, included: number,
): OrderItem[] {
  const item = (p: CatalogueProduct, quantity: number) => ({ sku: p.sku, quantity, unitAmount: p.unitAmount });
  if (product.kind === 'package') {
    const items = [item(product, 1)];
    const extra = performances - included;
    const licenceSku = Object.values(catalogue.products).find((p) => p.kind === 'licence');
    if (extra > 0 && licenceSku) items.push(item(licenceSku, extra));
    return items;
  }
  if (product.kind === 'licence') return [item(product, performances)];
  return [item(product, 1)];
}

class NotOurSession extends Error {}

/**
 * The pending order for a session, rebuilt from session metadata and the
 * catalogue when /api/checkout's insert failed. Sessions without our metadata
 * (e.g. a Payment Link made in the Dashboard) throw NotOurSession.
 */
async function ensureOrder(
  db: D1Database, s: Stripe.Checkout.Session, catalogue: Catalogue, log: (f: Record<string, unknown>) => void,
): Promise<OrderRow> {
  const found = await getOrderBySession(db, s.id);
  if (found) return found;
  const md = s.metadata ?? {};
  if (!md.sku || !md.orderId) throw new NotOurSession();
  const product = findProduct(catalogue, md.sku);
  // Retryable: the owner can restore the product and Stripe will redeliver.
  if (!product) throw new Error('cannot rebuild order: sku not in catalogue');
  const other = await getOrderById(db, md.orderId);
  if (other) throw new Error('order id already belongs to another session');

  let items: OrderItem[];
  let performances: number;
  let perusalMusical: string | null = null;
  // C-20: a cart session lists its lines as item_1..item_n. They are resolved again with the checkout rules (a product
  // made unavailable since is still delivered; a missing product or unmapped perusal musical fails so Stripe retries).
  const cart = decodeCartMetadata(md);
  if (cart) {
    const r = resolveCart(cart, catalogue, { rebuild: true });
    if (!r.lines.length) throw new Error(`cannot rebuild order: cart does not resolve (${Object.values(r.codes).join(',')})`);
    items = cartItems(r.lines, catalogue, { rebuild: true }).items;
    performances = r.lines.find((l) => l.product.kind === 'package')?.performances ?? 1;
    perusalMusical = r.lines.find((l) => l.product.kind === 'perusal')?.musical ?? null;
  } else {
    const included = posInt(md.includedPerformances)
      ?? Math.max(1, catalogue.licence.includedPerformances ?? DEFAULT_INCLUDED_PERFORMANCES);
    performances = posInt(md.performances) ?? (product.kind === 'package' ? included : 1);
    items = itemsFromMetadata(catalogue, product, performances, included);
    // C-14: the musical chosen at checkout (our own metadata, set only after validation). It is stored once, here.
    if (product.kind === 'perusal' && md.perusalMusical) {
      if (!perusalEntry(product, md.perusalMusical)) throw new Error('cannot rebuild order: perusal musical not in catalogue');
      perusalMusical = md.perusalMusical;
    }
  }
  // C-17: the answers the buyer gave on our page (metadata) and the contact address Stripe was given.
  const a = answersFromMetadata(md);
  try {
    await createPendingOrder(db, {
      id: md.orderId,
      stripeSessionId: s.id,
      customerEmail: s.customer_email ?? '',
      schoolName: a.school ?? '',
      contactName: a.contactName,
      howHeard: a.howHeard,
      state: a.state,
      howHeardOther: a.howHeardOther,
      performanceDates: a.performanceDates,
      performanceVenue: a.performanceVenue,
      performanceDetails: combinedDetails(a),
      performances,
      items,
      amountTotal: items.reduce((t, i) => t + i.unitAmount * i.quantity, 0),
      currency: s.currency ?? catalogue.currency,
      perusalMusical,
    });
    log({ orderId: md.orderId, outcome: 'order_rebuilt' });
  } catch (e) {
    // A concurrent delivery may have rebuilt it first.
    const again = await getOrderBySession(db, s.id);
    if (again) return again;
    throw e;
  }
  const row = await getOrderBySession(db, s.id);
  if (!row) throw new Error('rebuilt order not found');
  return row;
}

/**
 * Orders created by /api/checkout carry a Checkout Session id (cs_...). Their
 * invoice comes from `invoice_creation` and is informational only.
 * C-08 orders store `invreq_<uuid>` in stripe_session_id.
 */
export const isCheckoutOrder = (o: OrderRow) => o.stripe_session_id.startsWith('cs_');

interface Handled { orderId?: string | null; outcome: string }

async function dispatch(event: Stripe.Event, base: Omit<FulfilmentContext, 'details' | 'session' | 'invoice'>,
  log: (f: Record<string, unknown>) => void, seen: { orderId?: string }): Promise<Handled> {
  const { db, catalogue } = base;
  const track = (o: OrderRow) => { seen.orderId = o.id; return o; };

  const fulfilSession = async (s: Stripe.Checkout.Session): Promise<Handled> => {
    const order = track(await ensureOrder(db, s, catalogue, log));
    // C-07: mark our perusal credit code redeemed (idempotent) before fulfilment so the owner email can report it.
    const redeemedPromo = await trackRedemption(db, base.stripe, s, order.id, log);
    const r = await fulfilOrder(order, { ...base, session: s, details: detailsFromSession(s), redeemedPromo });
    return { orderId: order.id, outcome: r.outcome };
  };

  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        const s = event.data.object;
        if (s.payment_status === 'paid' || s.payment_status === 'no_payment_required') return await fulfilSession(s);
        // Async payment methods: keep the buyer's details, wait for async_payment_succeeded.
        const order = track(await ensureOrder(db, s, catalogue, log));
        await updateOrderDetails(db, order.id, detailsFromSession(s));
        return { orderId: order.id, outcome: 'awaiting_payment' };
      }
      case 'checkout.session.async_payment_succeeded': {
        const s = event.data.object;
        if (s.payment_status !== 'paid') {
          return { orderId: s.metadata?.orderId ?? null, outcome: 'not_paid_ignored' };
        }
        return await fulfilSession(s);
      }
      case 'checkout.session.async_payment_failed': {
        const s = event.data.object;
        const order = track(await ensureOrder(db, s, catalogue, log));
        await updateOrderDetails(db, order.id, detailsFromSession(s));
        const changed = await markOrderFailed(db, order.id);
        return { orderId: order.id, outcome: changed ? 'failed' : 'unchanged' };
      }
      case 'checkout.session.expired': {
        // Abandoned or timed-out Checkout (C-12): the buyer never paid. Only a
        // still-pending order moves to failed; markOrderFailed never touches
        // paid, fulfilled or refunded rows. A later completed event still
        // fulfils a failed order (markOrderPaid accepts pending and failed).
        const s = event.data.object;
        const orderId = s.metadata?.orderId;
        // The session id is authoritative. Fall back to metadata.orderId only
        // when that order belongs to this very session.
        let order = await getOrderBySession(db, s.id);
        if (!order && orderId) {
          const byId = await getOrderById(db, orderId);
          if (byId && byId.stripe_session_id === s.id) order = byId;
        }
        if (!order) return { orderId: orderId ?? null, outcome: 'order_not_found' };
        track(order);
        const changed = await markOrderFailed(db, order.id);
        return { orderId: order.id, outcome: changed ? 'failed' : 'unchanged' };
      }
      case 'invoice.paid': {
        const inv = event.data.object;
        const orderId = inv.metadata?.orderId;
        if (!orderId) return { outcome: 'ignored_no_order' };
        const order = await getOrderById(db, orderId);
        // A checkout invoice can arrive before its order row is written (or after
        // a failed insert); checkout.session.completed stores session.invoice anyway.
        if (!order) return { orderId, outcome: 'order_not_found' };
        track(order);
        if (isCheckoutOrder(order)) {
          const stored = inv.id ? await setOrderInvoiceId(db, order.id, inv.id) : false;
          return { orderId, outcome: stored ? 'invoice_recorded' : 'invoice_unchanged' };
        }
        // C-08 invoice-request flow: same fulfilment as a paid checkout. The order
        // (school, performances, dates, licence number) was stored when the request
        // was made; the invoice supplies what Stripe knows. Paying by card and
        // "paid out of band" (bank transfer marked paid in the Dashboard) both emit invoice.paid.
        const settled = order.status === 'fulfilled' || order.status === 'refunded';
        const r = await fulfilOrder(order, {
          ...base,
          invoice: inv,
          // A replay for a finished order needs no Stripe lookup.
          details: settled ? undefined : await detailsFromInvoice(inv, base.stripe),
        });
        return { orderId, outcome: r.outcome };
      }
      case 'invoice.voided':
      case 'invoice.marked_uncollectible': {
        const inv = event.data.object;
        const orderId = inv.metadata?.orderId;
        if (!orderId) return { outcome: 'ignored_no_order' };
        const order = await getOrderById(db, orderId);
        if (!order) return { orderId, outcome: 'order_not_found' };
        track(order);
        // Checkout invoices are informational: their order follows the session.
        if (isCheckoutOrder(order)) return { orderId, outcome: 'ignored_checkout_invoice' };
        const changed = await markOrderFailed(db, order.id);
        return { orderId, outcome: changed ? 'failed' : 'unchanged' };
      }
      case 'charge.refunded': {
        const ch = event.data.object;
        const pi = idOf(ch.payment_intent);
        if (!pi) return { outcome: 'no_payment_intent' };
        const order = await getOrderByPaymentIntent(db, pi);
        if (!order) return { outcome: 'order_not_found' };
        if (!(ch.refunded || ch.amount_refunded >= ch.amount)) return { orderId: order.id, outcome: 'partial_refund' };
        const changed = await markOrderRefunded(db, pi);
        return { orderId: order.id, outcome: changed ? 'refunded' : 'unchanged' };
      }
      default:
        return { outcome: 'ignored' };
    }
  } catch (e) {
    if (e instanceof NotOurSession) return { outcome: 'ignored_not_our_session' };
    throw e;
  }
}

export async function handleWebhook(request: Request, env: WebhookEnv, deps: WebhookDeps = {}): Promise<Response> {
  if (request.method !== 'POST') return text('Method not allowed', 405, { allow: 'POST' });

  const secret = env.STRIPE_WEBHOOK_SECRET;
  let key: string;
  try {
    if (!secret) throw new Error('STRIPE_WEBHOOK_SECRET is not set');
    key = assertKeyAllowed(env.STRIPE_SECRET_KEY, env.STRIPE_LIVE_ALLOWED);
  } catch (e) {
    logLine({ outcome: 'config_error', error: (e as Error).message });
    return text('Webhook is not configured.', 500);
  }

  // Raw body first: the signature covers the exact bytes Stripe sent.
  const body = await request.text();
  const sig = request.headers.get('stripe-signature');
  if (!sig) {
    logLine({ outcome: 'invalid_signature', reason: 'missing header' });
    return text('invalid signature', 400);
  }

  const stripe = createStripe(key, env, deps.fetch);
  let event: Stripe.Event;
  try {
    // Default tolerance (300 s) rejects stale or replayed-later signatures.
    event = await stripe.webhooks.constructEventAsync(body, sig, secret, undefined, Stripe.createSubtleCryptoProvider());
  } catch {
    logLine({ outcome: 'invalid_signature' });
    return text('invalid signature', 400);
  }

  const base = { type: event.type, eventId: event.id };
  if (event.livemode && env.STRIPE_LIVE_ALLOWED !== 'true') {
    // A genuine live event on a test-mode deployment: refuse without touching
    // data, and fail so Stripe keeps it for retry once live mode is configured.
    logLine({ ...base, outcome: 'livemode_refused' });
    return text('Live events are not accepted.', 500);
  }

  const db = env.DB;
  const claim = await claimEvent(db, event.id, event.type);
  if (claim.status === 'done') {
    logLine({ ...base, outcome: 'duplicate' });
    return json({ received: true, duplicate: true });
  }
  if (claim.status === 'in_progress') {
    logLine({ ...base, outcome: 'in_progress' });
    return json({ received: true, retry: true }, 409);
  }

  const seen: { orderId?: string } = {};
  const log = (f: Record<string, unknown>) => logLine({ ...base, ...f });
  try {
    const r = await dispatch(event, {
      db,
      catalogue: deps.catalogue ?? getCatalogue(),
      steps: deps.steps ?? fulfilmentSteps,
      env,
      stripe,
      event: { id: event.id, type: event.type },
      now: deps.now,
      log,
    }, log, seen);
    await completeEvent(db, event.id);
    log({ orderId: r.orderId ?? null, outcome: r.outcome });
    return json({ received: true });
  } catch (e) {
    await releaseEvent(db, event.id, claim.token).catch(() => false);
    const busy = e instanceof FulfilmentBusyError;
    log({ orderId: seen.orderId ?? null, outcome: busy ? 'in_progress' : 'error', error: (e as Error).message });
    return busy ? json({ received: true, retry: true }, 409) : text('Webhook handling failed.', 500);
  }
}
