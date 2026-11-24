// C-07: the perusal credit (a one-use promotion code earned by buying a
// perusal script), its redemption tracking, and the school check for amended
// licences. Stripe is reached only through ctx.stripe (test-mode checked).
import type Stripe from 'stripe';
import type { Catalogue } from './catalogue';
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
    if (product.kind !== 'perusal' || cfg.perusalCredit !== true) return;

    const existing = await getPromoCreditByOrder(ctx.db, order.id);
    if (existing) { job.outputs.promoCode = existing.code; job.outputs.promoAmount = existing.amount; return; }

    const stripe = ctx.stripe;
    if (!stripe) throw new Error(`order ${order.id}: Stripe client missing for perusal credit`);
    const min = cheapestPackageCents(ctx.catalogue);
    if (min === null) {
      ctx.log?.({ orderId: order.id, step: 'perusal-credit', outcome: 'no_package_for_credit' });
      return;
    }
    const amount = product.unitAmount;
    const currency = ctx.catalogue.currency;
    const secret = String(ctx.env.DOWNLOAD_SIGNING_KEY ?? ctx.env.STRIPE_SECRET_KEY ?? '');
    const code = await perusalCodeFor(order.id, secret);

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
    }, { idempotencyKey: `${order.id}:perusal-promo` });

    await createPromoCredit(ctx.db, code, order.id, amount);
    job.outputs.promoCode = code;
    job.outputs.promoAmount = amount;
    ctx.log?.({ orderId: order.id, step: 'perusal-credit', outcome: 'issued' });
  },
};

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
