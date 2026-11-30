// C-07: the perusal credit (a one-use promotion code earned by buying a
// perusal script), its redemption tracking, and the school check for amended
// licences. Stripe is reached only through ctx.stripe (test-mode checked).
import type Stripe from 'stripe';
import type { Catalogue, CatalogueProduct } from './catalogue';
import {
  createPromoCredit, getPromoCredit, getPromoCreditByOrder, redeemPromoCredit,
  type D1Database, type LicenceRow,
} from './db';
import { addMonthsUtc, type FulfilmentJob, type FulfilmentStep } from './fulfilment';

// ------------------------------------------------------------ the credit code

/** No 0/O, 1/I/L, 5/S, 2/Z, 8/B: codes are read out and typed by hand. */
export const CODE_ALPHABET = 'ACDEFGHJKMNPQRTUVWXY3469';
export const CODE_PREFIX = 'PERUSAL-';
export const CODE_LENGTH = 8;

/**
 * The code for an order. Deterministic (HMAC of the order id) so a retry sends
 * Stripe the same parameters under the same idempotency key, and keyed so it
 * cannot be worked out from the order id alone.
 */
export async function perusalCodeFor(orderId: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret || 'epmusic'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`perusal-code.${orderId}`)));
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_ALPHABET[mac[i] % CODE_ALPHABET.length];
  return CODE_PREFIX + s;
}

/** Coupon id: changes with the price, so an edited price gets a new coupon. */
export const couponIdFor = (amountCents: number) => `perusal-credit-${amountCents}`;

/** The cheapest available package: the credit only applies to a musical package. */
export function cheapestPackageCents(c: Catalogue): number | null {
  const prices = Object.values(c.products).filter((p) => p.kind === 'package' && p.available).map((p) => p.unitAmount);
  return prices.length ? Math.min(...prices) : null;
}

const isMissing = (e: unknown) => (e as { code?: string })?.code === 'resource_missing'
  || (e as { statusCode?: number })?.statusCode === 404;

async function ensureCoupon(stripe: Stripe, orderId: string, amountCents: number, currency: string): Promise<string> {
  const id = couponIdFor(amountCents);
  try {
    await stripe.coupons.retrieve(id);
    return id;
  } catch (e) {
    if (!isMissing(e)) throw e;
  }
  try {
    await stripe.coupons.create(
      { id, amount_off: amountCents, currency, duration: 'once', name: 'Perusal credit' },
      { idempotencyKey: `${orderId}:perusal-coupon` },
    );
  } catch (e) {
    // Another order may have created it between our lookup and create.
    try { await stripe.coupons.retrieve(id); } catch { throw e; }
  }
  return id;
}

/**
 * Perusal purchase: issues a one-use promotion code worth the perusal price,
 * redeemable only on an order of at least the cheapest package. Side effect,
 * so recorded once done; the credit is also stored in promo_credits and a
 * retry reuses it rather than asking Stripe for a second code.
 */
export const perusalCreditStep: FulfilmentStep = {
  name: 'perusal-credit',
  async run(job: FulfilmentJob) {
    const { order, ctx, product } = job;
    const cfg = ctx.catalogue.licence;
    if (cfg.perusalCredit !== true) return;
    // C-20: a cart may hold perusal scripts for several musicals (and its first line need not be one).
    const perusalLines = (job.lines?.length ?? 0) > 1 ? (job.lines ?? []).filter((l) => l.product.kind === 'perusal') : [];
    if (perusalLines.length > 1) {
      // One code per perusal line, each recorded as its own sub-step so a retry never issues it twice.
      for (const line of perusalLines) {
        const sub = `perusal-credit:${line.musical ?? ''}`;
        if (job.completed?.has(sub)) continue;
        const c = await issueCredit(job, line.product, line.musical);
        if (c) creditsOut(job).set(line.musical ?? '', c);
        if (!job.record) throw new Error('fulfilment job cannot record sub-steps');
        await job.record(sub);
      }
      return;
    }
    // One perusal line (alone, or in a cart): exactly the C-07 code, keys and stored row.
    const p = perusalLines[0]?.product ?? product;
    if (p.kind !== 'perusal') return;
    const c = await issueCredit(job, p, null);
    if (!c) return;
    job.outputs.promoCode = c.code;
    job.outputs.promoAmount = c.amount;
    if (perusalLines[0]) creditsOut(job).set(perusalLines[0].musical ?? '', c);
  },
};

/** C-20: the codes issued in this run, by perusal musical. */
function creditsOut(job: FulfilmentJob): Map<string, { code: string; amount: number }> {
  let m = job.outputs.promoCodes as Map<string, { code: string; amount: number }> | undefined;
  if (!(m instanceof Map)) { m = new Map(); job.outputs.promoCodes = m; }
  return m;
}

const secretOf = (job: Pick<FulfilmentJob, 'ctx'>) => String(job.ctx.env.DOWNLOAD_SIGNING_KEY ?? job.ctx.env.STRIPE_SECRET_KEY ?? '');

/**
 * The code a perusal line earns. `musical` null: the C-07 code (HMAC of the order id), used whenever the order has
 * one perusal line; each line of a cart with several perusal lines gets its own code from the order id and its musical.
 */
export function perusalCodeForLine(orderId: string, musical: string | null, secret: string): Promise<string> {
  return perusalCodeFor(musical ? `${orderId}.${musical}` : orderId, secret);
}

/** Issues (or finds again) one perusal credit. Null when no package is on sale to spend it on. */
async function issueCredit(
  job: FulfilmentJob, product: CatalogueProduct, musical: string | null,
): Promise<{ code: string; amount: number } | null> {
  const { order, ctx } = job;
  const cfg = ctx.catalogue.licence;
  // A retry reuses the stored credit rather than asking Stripe for a second code.
  if (musical === null) {
    const existing = await getPromoCreditByOrder(ctx.db, order.id);
    if (existing) return { code: existing.code, amount: existing.amount };
  }
  const code = await perusalCodeForLine(order.id, musical, secretOf(job));
  if (musical !== null) {
    const existing = await getPromoCredit(ctx.db, code);
    if (existing && existing.earned_order_id === order.id) return { code: existing.code, amount: existing.amount };
    if (existing) throw new Error(`order ${order.id}: perusal code already belongs to another order`);
  }

  const stripe = ctx.stripe;
  if (!stripe) throw new Error(`order ${order.id}: Stripe client missing for perusal credit`);
  const min = cheapestPackageCents(ctx.catalogue);
  if (min === null) {
    ctx.log?.({ orderId: order.id, step: 'perusal-credit', outcome: 'no_package_for_credit' });
    return null;
  }
  const amount = product.unitAmount;
  const currency = ctx.catalogue.currency;
  const suffix = musical !== null ? `:${musical}` : '';

  const coupon = await ensureCoupon(stripe, order.id, amount, currency);
  const months = Number(cfg.perusalCreditMonths);
  // Expiry counts from the order's creation so a retry sends identical parameters.
  const expiresAt = Number.isFinite(months) && months > 0
    ? Math.floor(addMonthsUtc(new Date(order.created_at), Math.floor(months)).getTime() / 1000) : undefined;
  await stripe.promotionCodes.create({
    promotion: { type: 'coupon', coupon },
    code,
    max_redemptions: 1,
    restrictions: { minimum_amount: min, minimum_amount_currency: currency },
    metadata: { orderId: order.id },
    ...(expiresAt ? { expires_at: expiresAt } : {}),
  }, { idempotencyKey: `${order.id}:perusal-promo${suffix}` });

  await createPromoCredit(ctx.db, code, order.id, amount);
  ctx.log?.({ orderId: order.id, step: 'perusal-credit', outcome: 'issued' });
  return { code, amount };
}

/**
 * C-20: the code each perusal line of a cart earned, by musical: this run's output, else promo_credits (the step and
 * its sub-steps are recorded, so a retry has nothing in job.outputs).
 */
export async function issuedCredits(job: FulfilmentJob): Promise<Map<string, { code: string; amount: number }>> {
  const out = new Map<string, { code: string; amount: number }>();
  const lines = (job.lines ?? []).filter((l) => l.product.kind === 'perusal');
  const ran = job.outputs.promoCodes instanceof Map ? job.outputs.promoCodes as Map<string, { code: string; amount: number }> : new Map();
  for (const line of lines) {
    const key = line.musical ?? '';
    const hit = ran.get(key);
    if (hit) { out.set(key, hit); continue; }
    const row = lines.length > 1
      ? await getPromoCredit(job.ctx.db, await perusalCodeForLine(job.order.id, line.musical, secretOf(job)))
      : await getPromoCreditByOrder(job.ctx.db, job.order.id);
    if (row && row.earned_order_id === job.order.id) out.set(key, { code: row.code, amount: row.amount });
  }
  return out;
}

/**
 * The code this order earned, for the emails. The step is recorded once done,
 * so on a retry job.outputs is empty: read it back from promo_credits.
 */
export async function issuedCredit(job: FulfilmentJob): Promise<{ code: string; amount: number } | null> {
  const code = job.outputs.promoCode;
  if (typeof code === 'string') return { code, amount: Number(job.outputs.promoAmount) || job.product.unitAmount };
  if (job.product.kind !== 'perusal') return null;
  const row = await getPromoCreditByOrder(job.ctx.db, job.order.id);
  return row ? { code: row.code, amount: row.amount } : null;
}

// ---------------------------------------------------------------- redemption

type Ref = string | { id?: string; code?: string } | null | undefined;

/** Promotion code ids or objects a session used, from session.discounts and total_details.breakdown. */
function promotionRefs(s: Stripe.Checkout.Session): Ref[] {
  const refs: Ref[] = [];
  for (const d of s.discounts ?? []) refs.push(d.promotion_code as Ref);
  const breakdown = (s.total_details as { breakdown?: { discounts?: unknown[] } } | undefined)?.breakdown?.discounts ?? [];
  for (const b of breakdown) {
    const disc = (b as { discount?: { promotion_code?: Ref; promotion?: { promotion_code?: Ref } } }).discount;
    refs.push(disc?.promotion_code ?? disc?.promotion?.promotion_code);
  }
  return refs.filter(Boolean);
}

export interface RedeemedPromo { code: string; discountCents: number }

/**
 * Marks our promo_credits code redeemed by this order when the paid session
 * used it. Idempotent: a replay finds the code already recorded against the
 * same order. Codes that are not ours, or were already used by another order,
 * are ignored. Returns what the owner email reports, or null.
 */
export async function trackRedemption(
  db: D1Database, stripe: Stripe | undefined, s: Stripe.Checkout.Session, orderId: string,
  log?: (f: Record<string, unknown>) => void,
): Promise<RedeemedPromo | null> {
  const seen = new Set<string>();
  for (const ref of promotionRefs(s)) {
    let code = typeof ref === 'object' && ref ? ref.code : undefined;
    const id = typeof ref === 'string' ? ref : ref?.id;
    if (!code) {
      if (!id || seen.has(id)) continue;
      seen.add(id);
      if (!stripe) throw new Error('Stripe client missing to look up promotion code');
      code = (await stripe.promotionCodes.retrieve(id)).code;
    }
    const credit = await getPromoCredit(db, code);
    if (!credit) { log?.({ orderId, outcome: 'promo_not_ours' }); continue; }
    await redeemPromoCredit(db, code, orderId);
    const after = await getPromoCredit(db, code);
    if (after?.redeemed_order_id !== orderId) { log?.({ orderId, outcome: 'promo_used_elsewhere' }); continue; }
    const discount = s.total_details?.amount_discount;
    log?.({ orderId, outcome: 'promo_redeemed' });
    return { code, discountCents: typeof discount === 'number' && discount > 0 ? discount : credit.amount };
  }
  return null;
}

// ------------------------------------------------------------- school check

/** Lower case, accents and punctuation removed, whitespace collapsed. "St. Mary's  P.S." equals "st marys ps". */
export function normaliseSchool(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();
}

export type LicenceCheckResult = 'matched' | 'school-mismatch' | 'unknown-number';
export interface LicenceCheck { result: LicenceCheckResult; licenceNumber: string; onFileSchool?: string }

/**
 * An extra licence amends the quoted licence only when the school names agree
 * (case, spacing and punctuation ignored; "Primary School" vs "PS" is not
 * folded). Returns null when no number was supplied.
 */
export function checkAmendedLicence(
  supplied: string | null, found: LicenceRow | null, schoolName: string,
): LicenceCheck | null {
  if (!supplied) return null;
  if (!found) return { result: 'unknown-number', licenceNumber: supplied };
  const a = normaliseSchool(found.school_name);
  const ok = a !== '' && a === normaliseSchool(schoolName);
  return { result: ok ? 'matched' : 'school-mismatch', licenceNumber: found.licence_number, onFileSchool: found.school_name };
}
