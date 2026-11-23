// Plain-SQL D1 helpers (binding DB). No ORM. All times are ISO-8601 UTC.
// Minimal structural subset of Cloudflare's D1 binding type. Declared here so
// the code type-checks without @cloudflare/workers-types; the real binding
// (env.DB) satisfies it.
export interface D1Result { meta: { changes?: number } }
export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  run(): Promise<D1Result>;
  first<T = unknown>(): Promise<T | null>;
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
}

const now = () => new Date().toISOString();

export interface NewOrder {
  /** Optional pre-generated id (checkout puts it in Stripe metadata). */
  id?: string;
  stripeSessionId: string;
  customerEmail: string;
  schoolName: string;
  performances: number;
  performanceDetails?: string | null;
  items: OrderItem[];
  amountTotal: number;
  currency?: string;
}

export async function createPendingOrder(db: D1Database, o: NewOrder): Promise<string> {
  const id = o.id ?? crypto.randomUUID();
  const t = now();
  await db
    .prepare(
      `INSERT INTO orders (id, stripe_session_id, status, customer_email, school_name, performances,
         performance_details, items_json, amount_total, currency, created_at, updated_at)
       VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, o.stripeSessionId, o.customerEmail, o.schoolName, o.performances,
      o.performanceDetails ?? null, JSON.stringify(o.items), o.amountTotal, o.currency ?? 'aud', t, t)
    .run();
  return id;
}

export async function getOrderBySession(db: D1Database, sessionId: string): Promise<OrderRow | null> {
  return db.prepare('SELECT * FROM orders WHERE stripe_session_id = ?').bind(sessionId).first<OrderRow>();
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

/** True the first time an event id is seen, false on any replay. */
export async function markEventProcessed(db: D1Database, eventId: string, type: string): Promise<boolean> {
  const r = await db
    .prepare('INSERT OR IGNORE INTO processed_events (event_id, type, processed_at) VALUES (?, ?, ?)')
    .bind(eventId, type, now())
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
