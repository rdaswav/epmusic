// Plain-SQL D1 helpers (binding DB). No ORM. All times are ISO-8601 UTC.
// Minimal structural subset of Cloudflare's D1 binding type. Declared here so
// the code type-checks without @cloudflare/workers-types; the real binding
// (env.DB) satisfies it.
export interface D1Result { meta: { changes?: number } }
export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  run(): Promise<D1Result>;
  first<T = unknown>(): Promise<T | null>;
  all<T = unknown>(): Promise<{ results: T[] }>;
}
export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<unknown[]>;
}

export type OrderStatus = 'pending' | 'paid' | 'fulfilled' | 'refunded' | 'failed';

export interface OrderItem {
  sku: string;
  quantity: number;
  unitAmount: number;
  /** C-20 cart orders, package lines: the performances this package's licence covers (included plus extra). */
  performances?: number;
  /** C-20 cart orders, perusal lines: the chosen musical's slug. */
  musical?: string;
  /** C-20 cart orders, extra-performance lines (the licence product): the package sku they belong to. */
  extraFor?: string;
}

export interface OrderRow {
  id: string;
  stripe_session_id: string;
  stripe_payment_intent_id: string | null;
  stripe_invoice_id: string | null;
  status: OrderStatus;
  customer_email: string;
  school_name: string;
  performances: number;
  performance_details: string | null;
  items_json: string;
  amount_total: number;
  currency: string;
  licence_number: string | null;
  created_at: string;
  updated_at: string;
  /** 0002: licence number the buyer supplied for an additional licence. */
  existing_licence_number?: string | null;
  /** 0002: fulfilment lease expiry (ISO-8601 UTC), null when not fulfilling. */
  fulfil_lock_until?: string | null;
  /** 0006: musical slug chosen for a perusal order, set once when the order is created (C-14). */
  perusal_musical?: string | null;
  /** 0008 (C-17): answers to the checkout questions. Null on orders made before the questions existed. */
  contact_name?: string | null;
  how_heard?: string | null;
  how_heard_other?: string | null;
  performance_dates?: string | null;
  performance_venue?: string | null;
  state?: string | null;
}

export interface LicenceRow {
  licence_number: string;
  order_id: string;
  musical_slug: string;
  school_name: string;
  performances: number;
  issued_at: string;
  expires_at: string;
  amends_licence_number: string | null;
}

const now = () => new Date().toISOString();

export interface NewOrder {
  /** Optional pre-generated id (checkout puts it in Stripe metadata). */
  id?: string;
  stripeSessionId: string;
  customerEmail: string;
  schoolName: string;
  performances: number;
  /** Dates and venue as one text, for older readers (C-17 keeps writing it when either was given). */
  performanceDetails?: string | null;
  /** C-17 answers (all optional so older callers and tests keep working). */
  contactName?: string | null;
  howHeard?: string | null;
  state?: string | null;
  howHeardOther?: string | null;
  performanceDates?: string | null;
  performanceVenue?: string | null;
  items: OrderItem[];
  amountTotal: number;
  currency?: string;
  /** Licence sku only: the number the buyer says they already hold (C-08 sets it at creation). */
  existingLicenceNumber?: string | null;
  /** Perusal sku only: the musical slug the buyer chose, validated against the catalogue (C-14). */
  perusalMusical?: string | null;
}

export async function createPendingOrder(db: D1Database, o: NewOrder): Promise<string> {
  const id = o.id ?? crypto.randomUUID();
  const t = now();
  await db
    .prepare(
      `INSERT INTO orders (id, stripe_session_id, status, customer_email, school_name, performances,
         performance_details, items_json, amount_total, currency, existing_licence_number, perusal_musical,
         contact_name, how_heard, how_heard_other, performance_dates, performance_venue, state,
         created_at, updated_at)
       VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, o.stripeSessionId, o.customerEmail, o.schoolName, o.performances,
      o.performanceDetails ?? null, JSON.stringify(o.items), o.amountTotal, o.currency ?? 'aud',
      o.existingLicenceNumber ?? null, o.perusalMusical ?? null,
      o.contactName ?? null, o.howHeard ?? null, o.howHeardOther ?? null, o.performanceDates ?? null,
      o.performanceVenue ?? null, o.state ?? null, t, t)
    .run();
  return id;
}

export async function getOrderBySession(db: D1Database, sessionId: string): Promise<OrderRow | null> {
  return db.prepare('SELECT * FROM orders WHERE stripe_session_id = ?').bind(sessionId).first<OrderRow>();
}

export async function getOrderById(db: D1Database, id: string): Promise<OrderRow | null> {
  return db.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first<OrderRow>();
}

export async function getOrderByPaymentIntent(db: D1Database, paymentIntentId: string): Promise<OrderRow | null> {
  return db.prepare('SELECT * FROM orders WHERE stripe_payment_intent_id = ?').bind(paymentIntentId).first<OrderRow>();
}

export async function getLicence(db: D1Database, licenceNumber: string): Promise<LicenceRow | null> {
  return db.prepare('SELECT * FROM licences WHERE licence_number = ?').bind(licenceNumber).first<LicenceRow>();
}

/** Pending order -> failed (async payment failed). Never touches a paid, fulfilled or refunded order. */
export async function markOrderFailed(db: D1Database, orderId: string): Promise<boolean> {
  const r = await db
    .prepare(`UPDATE orders SET status = 'failed', updated_at = ? WHERE id = ? AND status = 'pending'`)
    .bind(now(), orderId)
    .run();
  return (r.meta.changes ?? 0) > 0;
}

/** Paid or fulfilled order -> refunded, matched on the payment intent. */
export async function markOrderRefunded(db: D1Database, paymentIntentId: string): Promise<boolean> {
  const r = await db
    .prepare(
      `UPDATE orders SET status = 'refunded', fulfil_lock_until = NULL, updated_at = ?
       WHERE stripe_payment_intent_id = ? AND status IN ('paid','fulfilled')`,
    )
    .bind(now(), paymentIntentId)
    .run();
  return (r.meta.changes ?? 0) > 0;
}

/** Order fields taken from a verified Stripe object. Null/undefined leaves a field unchanged. */
export interface OrderDetails {
  customerEmail?: string | null;
  schoolName?: string | null;
  performances?: number | null;
  performanceDetails?: string | null;
  /** C-17: answers to the checkout questions (null/undefined leaves a stored value unchanged). */
  contactName?: string | null;
  howHeard?: string | null;
  state?: string | null;
  howHeardOther?: string | null;
  performanceDates?: string | null;
  performanceVenue?: string | null;
  paymentIntentId?: string | null;
  /** Only stored when the order has no invoice id yet. */
  invoiceId?: string | null;
  /** Amount actually charged (cents), after any promotion code. */
  amountTotal?: number | null;
  currency?: string | null;
  existingLicenceNumber?: string | null;
}

/** Writes details onto an order that is not yet fulfilled or refunded. */
export async function updateOrderDetails(db: D1Database, orderId: string, d: OrderDetails): Promise<boolean> {
  const perf = Number.isInteger(d.performances) && (d.performances as number) >= 1 ? d.performances : null;
  const amount = Number.isInteger(d.amountTotal) && (d.amountTotal as number) >= 0 ? d.amountTotal : null;
  const r = await db
    .prepare(
      `UPDATE orders SET
         customer_email = COALESCE(NULLIF(?, ''), customer_email),
         school_name = COALESCE(NULLIF(?, ''), school_name),
         performances = COALESCE(?, performances),
         performance_details = COALESCE(NULLIF(?, ''), performance_details),
         contact_name = COALESCE(NULLIF(?, ''), contact_name),
         how_heard = COALESCE(NULLIF(?, ''), how_heard),
         how_heard_other = COALESCE(NULLIF(?, ''), how_heard_other),
         performance_dates = COALESCE(NULLIF(?, ''), performance_dates),
         performance_venue = COALESCE(NULLIF(?, ''), performance_venue),
         state = COALESCE(NULLIF(?, ''), state),
         stripe_payment_intent_id = COALESCE(?, stripe_payment_intent_id),
         stripe_invoice_id = COALESCE(stripe_invoice_id, ?),
         amount_total = COALESCE(?, amount_total),
         currency = COALESCE(NULLIF(?, ''), currency),
         existing_licence_number = COALESCE(NULLIF(?, ''), existing_licence_number),
         updated_at = ?
       WHERE id = ? AND status IN ('pending','failed','paid')`,
    )
    .bind(d.customerEmail ?? null, d.schoolName ?? null, perf ?? null, d.performanceDetails ?? null,
      d.contactName ?? null, d.howHeard ?? null, d.howHeardOther ?? null, d.performanceDates ?? null,
      d.performanceVenue ?? null, d.state ?? null, d.paymentIntentId ?? null, d.invoiceId ?? null, amount ?? null, d.currency?.toLowerCase() ?? null,
      d.existingLicenceNumber ?? null, now(), orderId)
    .run();
  return (r.meta.changes ?? 0) > 0;
}

/** Stores the invoice id; never replaces a different one already stored. */
export async function setOrderInvoiceId(db: D1Database, orderId: string, invoiceId: string): Promise<boolean> {
  const r = await db
    .prepare(
      `UPDATE orders SET stripe_invoice_id = ?, updated_at = ?
       WHERE id = ? AND (stripe_invoice_id IS NULL OR stripe_invoice_id = ?)`,
    )
    .bind(invoiceId, now(), orderId, invoiceId)
    .run();
  return (r.meta.changes ?? 0) > 0;
}

/** Moves a pending (or failed) order to paid. False if no such order or already past pending. */
export async function markOrderPaid(
  db: D1Database,
  stripeSessionId: string,
  extra: { paymentIntentId?: string | null; invoiceId?: string | null } = {},
): Promise<boolean> {
  const r = await db
    .prepare(
      `UPDATE orders SET status = 'paid',
         stripe_payment_intent_id = COALESCE(?, stripe_payment_intent_id),
         stripe_invoice_id = COALESCE(?, stripe_invoice_id),
         updated_at = ?
       WHERE stripe_session_id = ? AND status IN ('pending','failed')`,
    )
    .bind(extra.paymentIntentId ?? null, extra.invoiceId ?? null, now(), stripeSessionId)
    .run();
  return (r.meta.changes ?? 0) > 0;
}

/**
 * Records an event as done in one step: true the first time an event id is
 * seen, false on any replay. The webhook uses claimEvent/completeEvent/
 * releaseEvent instead, so a failed handler can be retried.
 */
export async function markEventProcessed(db: D1Database, eventId: string, type: string): Promise<boolean> {
  const r = await db
    .prepare('INSERT OR IGNORE INTO processed_events (event_id, type, processed_at) VALUES (?, ?, ?)')
    .bind(eventId, type, now())
    .run();
  return (r.meta.changes ?? 0) > 0;
}

export type EventClaim =
  /** This delivery owns the event; `token` identifies the claim for releaseEvent. */
  | { status: 'claimed'; token: string }
  /** Already handled successfully: do nothing. */
  | { status: 'done' }
  /** Another delivery is handling it right now: ask Stripe to retry later. */
  | { status: 'in_progress' };

/** Seconds after which a 'processing' claim is treated as abandoned (Worker killed mid-handler). */
export const EVENT_CLAIM_LEASE_SECONDS = 120;

/**
 * Atomically claims an event before any work is done (one INSERT ... ON
 * CONFLICT statement, so two concurrent deliveries can never both claim it).
 * A 'done' event is never claimed again. A 'processing' claim older than the
 * lease can be taken over, so a Worker killed mid-handler does not block
 * Stripe's retries forever.
 */
export async function claimEvent(
  db: D1Database, eventId: string, type: string,
  opts: { nowMs?: number; leaseSeconds?: number } = {},
): Promise<EventClaim> {
  const nowMs = opts.nowMs ?? Date.now();
  const token = new Date(nowMs).toISOString();
  const staleBefore = new Date(nowMs - (opts.leaseSeconds ?? EVENT_CLAIM_LEASE_SECONDS) * 1000).toISOString();
  const r = await db
    .prepare(
      `INSERT INTO processed_events (event_id, type, processed_at, state) VALUES (?, ?, ?, 'processing')
       ON CONFLICT(event_id) DO UPDATE SET processed_at = excluded.processed_at
       WHERE processed_events.state = 'processing' AND processed_events.processed_at < ?`,
    )
    .bind(eventId, type, token, staleBefore)
    .run();
  if ((r.meta.changes ?? 0) > 0) return { status: 'claimed', token };
  const row = await db
    .prepare('SELECT state FROM processed_events WHERE event_id = ?')
    .bind(eventId)
    .first<{ state: string }>();
  // A row that vanished was just released by a failed handler: retry later.
  return row?.state === 'done' ? { status: 'done' } : { status: 'in_progress' };
}

/** Marks a claimed event as handled. Later deliveries get 'done'. */
export async function completeEvent(db: D1Database, eventId: string): Promise<void> {
  await db
    .prepare(`UPDATE processed_events SET state = 'done', processed_at = ? WHERE event_id = ?`)
    .bind(now(), eventId)
    .run();
}

/**
 * Deletes this delivery's claim after a failure so Stripe's retry can run the
 * event. Only removes the claim identified by `token` and only while it is
 * still 'processing': never a done event, never another delivery's claim.
 */
export async function releaseEvent(db: D1Database, eventId: string, token: string): Promise<boolean> {
  const r = await db
    .prepare(`DELETE FROM processed_events WHERE event_id = ? AND state = 'processing' AND processed_at = ?`)
    .bind(eventId, token)
    .run();
  return (r.meta.changes ?? 0) > 0;
}

/** Atomically allocates the next number for the year, e.g. EP-2026-0001. */
export async function nextLicenceNumber(db: D1Database, year: number): Promise<string> {
  const row = await db
    .prepare(
      `INSERT INTO licence_counters (year, last) VALUES (?, 1)
       ON CONFLICT(year) DO UPDATE SET last = last + 1
       RETURNING last`,
    )
    .bind(year)
    .first<{ last: number }>();
  if (!row) throw new Error('licence counter failed');
  return `EP-${year}-${String(row.last).padStart(4, '0')}`;
}

export interface NewLicence {
  licenceNumber: string;
  orderId: string;
  musicalSlug: string;
  schoolName: string;
  performances: number;
  issuedAt: string;
  expiresAt: string;
  amendsLicenceNumber?: string | null;
}

export async function insertLicence(db: D1Database, l: NewLicence): Promise<void> {
  await db
    .prepare(
      `INSERT INTO licences (licence_number, order_id, musical_slug, school_name, performances,
         issued_at, expires_at, amends_licence_number) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(l.licenceNumber, l.orderId, l.musicalSlug, l.schoolName, l.performances,
      l.issuedAt, l.expiresAt, l.amendsLicenceNumber ?? null)
    .run();
}

export async function createPromoCredit(
  db: D1Database, code: string, earnedOrderId: string, amountCents: number,
): Promise<void> {
  await db
    .prepare('INSERT INTO promo_credits (code, earned_order_id, amount, created_at) VALUES (?, ?, ?, ?)')
    .bind(code, earnedOrderId, amountCents, now())
    .run();
}

export interface PromoCreditRow {
  code: string;
  earned_order_id: string;
  amount: number;
  redeemed_order_id: string | null;
  created_at: string;
  redeemed_at: string | null;
}

export async function getPromoCredit(db: D1Database, code: string): Promise<PromoCreditRow | null> {
  return db.prepare('SELECT * FROM promo_credits WHERE code = ?').bind(code).first<PromoCreditRow>();
}

export async function getPromoCreditByOrder(db: D1Database, earnedOrderId: string): Promise<PromoCreditRow | null> {
  return db.prepare('SELECT * FROM promo_credits WHERE earned_order_id = ?').bind(earnedOrderId).first<PromoCreditRow>();
}

/** One-use: true only for the call that actually redeems the code. */
export async function redeemPromoCredit(db: D1Database, code: string, redeemedOrderId: string): Promise<boolean> {
  const r = await db
    .prepare(
      `UPDATE promo_credits SET redeemed_order_id = ?, redeemed_at = ?
       WHERE code = ? AND redeemed_order_id IS NULL`,
    )
    .bind(redeemedOrderId, now(), code)
    .run();
  return (r.meta.changes ?? 0) > 0;
}

// ---------------------------------------------------------------- C-08

/** Requests from this email hash or IP hash since `sinceIso`. */
export async function countInvoiceRequests(
  db: D1Database, emailHash: string, ipHash: string, sinceIso: string,
): Promise<number> {
  const r = await db
    .prepare(`SELECT COUNT(*) AS n FROM invoice_requests WHERE (email_hash = ? OR ip_hash = ?) AND created_at > ?`)
    .bind(emailHash, ipHash, sinceIso)
    .first<{ n: number }>();
  return r?.n ?? 0;
}

/** Records one accepted request and prunes rows older than a day. */
export async function recordInvoiceRequest(db: D1Database, emailHash: string, ipHash: string): Promise<void> {
  const t = new Date();
  await db.batch([
    db.prepare('INSERT INTO invoice_requests (email_hash, ip_hash, created_at) VALUES (?, ?, ?)')
      .bind(emailHash, ipHash, t.toISOString()),
    db.prepare('DELETE FROM invoice_requests WHERE created_at < ?')
      .bind(new Date(t.getTime() - 24 * 3600 * 1000).toISOString()),
  ]);
}
