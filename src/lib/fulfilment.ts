// Order fulfilment, shared by the Stripe webhook (C-03) and the invoice-request
// flow (C-08). Safe to re-run for the same order: the licence number is
// allocated once, side-effect steps that already succeeded are skipped, and a
// per-order lease stops two deliveries running the steps at the same time.
import type Stripe from 'stripe';
import type { Catalogue, CatalogueProduct } from './catalogue';
import {
  getLicence, getOrderById, markOrderPaid, nextLicenceNumber, updateOrderDetails,
  type D1Database, type LicenceRow, type OrderDetails, type OrderItem, type OrderRow,
} from './db';
import { checkAmendedLicence, type LicenceCheck, type RedeemedPromo } from './perusal';

/** Seconds a fulfilment run holds the order before another run may take over. */
export const FULFIL_LOCK_SECONDS = 120;

export interface FulfilmentContext {
  db: D1Database;
  catalogue: Catalogue;
  /** Ordered steps run after payment (see fulfilment-steps.ts). */
  steps: readonly FulfilmentStep[];
  /** The whole Worker env (R2, Resend key, settings...), for steps. */
  env: Readonly<Record<string, unknown>>;
  /** Test-mode-checked Stripe client (mocked fetch in tests), for steps that call Stripe. */
  stripe?: Stripe;
  /** The verified event that triggered this run. */
  event: { id: string; type: string };
  /** Present for checkout.session.* events. */
  session?: Stripe.Checkout.Session;
  /** Present for invoice.paid (C-08 invoice-request flow). */
  invoice?: Stripe.Invoice;
  /** C-07: our perusal credit code this order paid with (set by the webhook before fulfilment). */
  redeemedPromo?: RedeemedPromo | null;
  /** Fields from the verified Stripe object, written onto the order first. */
  details?: OrderDetails;
  now?: () => Date;
  /** Structured log line; must not be given PII. */
  log?: (fields: Record<string, unknown>) => void;
}

/** What every step receives. */
export interface FulfilmentJob {
  /** The order as stored: status 'paid', details applied, licence_number set when a licence exists. */
  order: OrderRow;
  /** Main product: the first stored item. */
  product: CatalogueProduct;
  items: OrderItem[];
  /** The licence issued for this order (package and licence skus), else null. Same row on every re-run. */
  licence: LicenceRow | null;
  /** Licence sku only: the existing licence being amended: its number is in `licences` AND the school name matches (C-07). */
  amendedLicence: LicenceRow | null;
  /** Licence sku only: the number the buyer supplied, even if unknown here (e.g. a Wix-era licence). */
  existingLicenceNumber: string | null;
  /** Licence sku only: outcome of the school check on the supplied number (C-07), null when none was supplied. */
  licenceCheck?: LicenceCheck | null;
  /** In-memory hand-off between steps in this run (e.g. C-05 puts the PDF bytes here for C-06). */
  outputs: Record<string, unknown>;
  ctx: FulfilmentContext;
}

export interface FulfilmentStep {
  /** Stable id, recorded in `fulfilment_steps`. Never rename a shipped step. */
  name: string;
  /**
   * false (default): the step has an external side effect (email, Stripe call).
   * It is recorded once it succeeds and skipped on later runs for the order.
   * true: the step is safe to repeat (e.g. building the PDF into job.outputs)
   * and runs on every attempt, so later steps always get its output.
   */
  repeatable?: boolean;
  run(job: FulfilmentJob): Promise<void>;
}

export type FulfilmentOutcome = 'fulfilled' | 'already_fulfilled' | 'not_payable';

export interface FulfilmentResult {
  outcome: FulfilmentOutcome;
  order: OrderRow;
  licenceNumber: string | null;
}

/** Another run holds this order's fulfilment lease. Retry later. */
export class FulfilmentBusyError extends Error {
  constructor(orderId: string) { super(`fulfilment in progress for order ${orderId}`); }
}

export function addMonthsUtc(d: Date, months: number): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), lastDay),
    d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()));
}

export function findProduct(catalogue: Catalogue, sku: string | null | undefined): CatalogueProduct | undefined {
  return sku && Object.hasOwn(catalogue.products, sku) ? catalogue.products[sku] : undefined;
}

export const needsLicence = (p: CatalogueProduct) => p.kind === 'package' || p.kind === 'licence';

function parseItems(order: OrderRow): OrderItem[] {
  const v = JSON.parse(order.items_json) as unknown;
  if (!Array.isArray(v) || v.length === 0) throw new Error(`order ${order.id} has no items`);
  return v as OrderItem[];
}

async function reread(db: D1Database, id: string): Promise<OrderRow> {
  const o = await getOrderById(db, id);
  if (!o) throw new Error(`order ${id} vanished`);
  return o;
}

export async function fulfilOrder(order: OrderRow, ctx: FulfilmentContext): Promise<FulfilmentResult> {
  const { db } = ctx;
  const now = ctx.now?.() ?? new Date();
  const log = (f: Record<string, unknown>) => ctx.log?.({ orderId: order.id, ...f });
  const names = new Set<string>();
  for (const s of ctx.steps) {
    if (names.has(s.name)) throw new Error(`duplicate fulfilment step name ${s.name}`);
    names.add(s.name);
  }

  const done = (o: OrderRow, outcome: FulfilmentOutcome): FulfilmentResult =>
    ({ outcome, order: o, licenceNumber: o.licence_number });
  if (order.status === 'fulfilled') return done(order, 'already_fulfilled');
  if (order.status === 'refunded') return done(order, 'not_payable');

  if (ctx.details) await updateOrderDetails(db, order.id, ctx.details);
  // Never regresses a fulfilled or refunded order (only pending/failed move).
  await markOrderPaid(db, order.stripe_session_id, {
    paymentIntentId: ctx.details?.paymentIntentId, invoiceId: ctx.details?.invoiceId,
  });
  let cur = await reread(db, order.id);
  if (cur.status === 'fulfilled') return done(cur, 'already_fulfilled');
  if (cur.status !== 'paid') return done(cur, 'not_payable');

  const items = parseItems(cur);
  const product = findProduct(ctx.catalogue, items[0].sku);
  if (!product) throw new Error(`order ${cur.id}: sku not in catalogue`);

  // Record what Stripe charged; compare with the catalogue total of the stored items.
  const catalogueTotal = items.reduce((s, i) => s + i.unitAmount * i.quantity, 0);
  if (cur.amount_total !== catalogueTotal) {
    log({ outcome: 'amount_mismatch', charged: cur.amount_total, catalogueTotal });
  }

  // Per-order lease: only one run executes the steps at a time.
  const lockUntil = new Date(now.getTime() + FULFIL_LOCK_SECONDS * 1000).toISOString();
  const lock = await db
    .prepare(
      `UPDATE orders SET fulfil_lock_until = ? WHERE id = ? AND status = 'paid'
         AND (fulfil_lock_until IS NULL OR fulfil_lock_until < ?)`,
    )
    .bind(lockUntil, cur.id, now.toISOString())
    .run();
  if ((lock.meta.changes ?? 0) === 0) {
    cur = await reread(db, cur.id);
    if (cur.status === 'fulfilled') return done(cur, 'already_fulfilled');
    if (cur.status !== 'paid') return done(cur, 'not_payable');
    throw new FulfilmentBusyError(cur.id);
  }

  try {
    const existingLicenceNumber = product.kind === 'licence' ? cur.existing_licence_number ?? null : null;
    const foundLicence = existingLicenceNumber ? await getLicence(db, existingLicenceNumber) : null;
    // C-07: amend only when the school matches; otherwise issue a standalone licence and warn the owner.
    const licenceCheck = checkAmendedLicence(existingLicenceNumber, foundLicence, cur.school_name);
    const amendedLicence = licenceCheck?.result === 'matched' ? foundLicence : null;
    let licence: LicenceRow | null = null;

    if (needsLicence(product)) {
      if (!cur.licence_number) {
        const n = await nextLicenceNumber(db, now.getUTCFullYear());
        const musical = product.kind === 'package' ? product.musical ?? '' : amendedLicence?.musical_slug ?? '';
        if (licenceCheck?.result === 'unknown-number') log({ outcome: 'amend_target_unknown' });
        if (licenceCheck?.result === 'school-mismatch') log({ outcome: 'amend_school_mismatch' });
        if (!musical) log({ outcome: 'licence_musical_unknown' });
        const issued = now.toISOString();
        const expires = addMonthsUtc(now, ctx.catalogue.licence.validityMonths).toISOString();
        // One transaction: the order takes the number only if it has none, and
        // the licence row is written only if the order took this number.
        await db.batch([
          db.prepare(`UPDATE orders SET licence_number = ?, updated_at = ? WHERE id = ? AND licence_number IS NULL`)
            .bind(n, issued, cur.id),
          db.prepare(
            `INSERT INTO licences (licence_number, order_id, musical_slug, school_name, performances,
               issued_at, expires_at, amends_licence_number)
             SELECT ?, ?, ?, ?, ?, ?, ?, ?
             WHERE EXISTS (SELECT 1 FROM orders WHERE id = ? AND licence_number = ?)`,
          ).bind(n, cur.id, musical, cur.school_name, cur.performances, issued, expires,
            amendedLicence?.licence_number ?? null, cur.id, n),
        ]);
        cur = await reread(db, cur.id);
        log({ outcome: 'licence_issued', licenceNumber: cur.licence_number });
      }
      licence = await getLicence(db, cur.licence_number!);
      if (!licence) throw new Error(`order ${cur.id}: licence row missing`);
    }

    const completed = new Set(
      (await db.prepare('SELECT step FROM fulfilment_steps WHERE order_id = ?').bind(cur.id)
        .all<{ step: string }>()).results.map((r) => r.step),
    );
    const job: FulfilmentJob = {
      order: cur, product, items, licence, amendedLicence, existingLicenceNumber, licenceCheck, outputs: {}, ctx,
    };
    if (licenceCheck) job.outputs.licenceCheck = licenceCheck.result;
    for (const step of ctx.steps) {
      if (!step.repeatable && completed.has(step.name)) continue;
      await step.run(job);
      if (!step.repeatable) {
        await db.prepare('INSERT OR IGNORE INTO fulfilment_steps (order_id, step, completed_at) VALUES (?, ?, ?)')
          .bind(cur.id, step.name, new Date().toISOString()).run();
      }
    }

    await db
      .prepare(`UPDATE orders SET status = 'fulfilled', fulfil_lock_until = NULL, updated_at = ?
                WHERE id = ? AND status = 'paid'`)
      .bind(new Date().toISOString(), cur.id)
      .run();
    cur = await reread(db, cur.id);
    return done(cur, cur.status === 'fulfilled' ? 'fulfilled' : 'not_payable');
  } catch (e) {
    await db.prepare('UPDATE orders SET fulfil_lock_until = NULL WHERE id = ? AND fulfil_lock_until = ?')
      .bind(cur.id, lockUntil).run().catch(() => {});
    throw e;
  }
}
