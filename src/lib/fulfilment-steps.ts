// The ordered fulfilment steps the webhook runs after payment. Each task adds
// its step here, in this order:
//   C-05 licence PDF       (repeatable: builds the PDF into job.outputs and
//                           stores it in R2 at links.licencePdfKey(order))
//   C-04 download-links    (repeatable: signs fresh links into job.outputs.downloadLinks)
//   C-06 buyer-email, owner-email (side effects: recorded once sent)
//   C-07 perusal-credit    (side effect: Stripe promotion code, before buyer-email)
// The interface is FulfilmentStep in ./fulfilment.ts.
import type { FulfilmentJob, FulfilmentStep } from './fulfilment';
import type { Catalogue } from './catalogue';
import { playlistFor } from './playlist';
import { renderLicencePdf, type LicencePdfInput } from './licence-pdf';
import type { R2Bucket } from './r2';
import { issuedCredit, perusalCreditStep } from './perusal';
import { emailSettingsOf, renderBuyerEmail, renderOwnerEmail, sendEmail, type EmailEnv } from './email';
import { formText, howHeardText } from './checkout-form';
import { licencePdfKey, linkExpiry, perusalEntry, signDownloadLinks, type DownloadLink, type LinkEnv } from './links';

/** What download-links puts in job.outputs (read by C-06). */
export interface DownloadLinkOutputs {
  downloadLinks: DownloadLink[];
  /** ISO-8601 UTC expiry shared by every link in this run. */
  downloadLinksExpireAt: string;
}

/**
 * Signs one link per catalogue file of the order's main product (for a perusal
 * order: the one PDF of the chosen musical, C-14), plus the licence PDF. Repeatable: no side effect, so every run (including a retry
 * after a later step failed) hands C-06 freshly signed links. Throws when the
 * signing key, lifetime or SITE_URL is missing, so the webhook returns 500 and
 * Stripe retries instead of the order being marked fulfilled without links.
 *
 * C-05 hook: if C-05 sets job.outputs.licencePdfKey to licencePdfKey(order)
 * after storing the PDF, the link is included without an R2 lookup; otherwise
 * it is included when the object exists in DELIVERABLES.
 */
export const downloadLinksStep: FulfilmentStep = {
  name: 'download-links',
  repeatable: true,
  async run(job: FulfilmentJob) {
    const env = job.ctx.env as LinkEnv;
    const now = job.ctx.now?.() ?? new Date();
    const lic = licencePdfKey(job.order);
    const stored = lic !== null && job.outputs.licencePdfKey === lic ? true : undefined;
    const links = await signDownloadLinks(job.order, job.product, env, now, {
      licencePdf: stored,
      log: (f) => job.ctx.log?.({ orderId: job.order.id, step: 'download-links', ...f }),
    });
    const out: DownloadLinkOutputs = {
      downloadLinks: links,
      downloadLinksExpireAt: new Date(linkExpiry(env, now) * 1000).toISOString(),
    };
    Object.assign(job.outputs, out);
  },
};

// ---------------------------------------------------------------- licence-pdf

type WritableBucket = R2Bucket & {
  put(key: string, value: Uint8Array, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
};
type AssetsBinding = { fetch(req: Request): Promise<Response> };

/** Musical title for a licence: the product's own, else any product of the same musical slug. */
function musicalTitleFor(job: FulfilmentJob): string {
  if (job.product.musicalTitle) return job.product.musicalTitle;
  const slug = job.licence?.musical_slug;
  if (!slug) return '';
  const p = Object.values(job.ctx.catalogue.products).find((x) => x.musical === slug && x.musicalTitle);
  return p?.musicalTitle ?? '';
}

/**
 * The conditions printed on the licence: the product's own, else those of the
 * licence product (packages hold only a summary today; the full conditions
 * live on the Additional Performing Rights Licence product). Always verbatim.
 */
export function conditionsFor(product: { conditions?: string[] }, catalogue: Catalogue): string[] {
  if (product.conditions?.length) return product.conditions;
  const lic = Object.values(catalogue.products).find((p) => p.kind === 'licence' && p.conditions?.length);
  return lic?.conditions ?? [];
}

/** Loads settings.licence.signature (an image path) from the ASSETS binding, else R2 at assets<path>. Null if unavailable. */
export async function loadSignature(
  path: string | undefined, env: Readonly<Record<string, unknown>>,
): Promise<LicencePdfInput['signature']> {
  const p = typeof path === 'string' ? path.trim() : '';
  const m = /\.(png|jpe?g)$/i.exec(p);
  if (!p.startsWith('/') || p.includes('..') || !m) return null;
  const format = m[1].toLowerCase() === 'png' ? 'png' : 'jpg';
  try {
    const assets = env.ASSETS as AssetsBinding | undefined;
    if (assets) {
      const res = await assets.fetch(new Request(`https://assets.invalid${p}`));
      if (res.ok) return { bytes: new Uint8Array(await res.arrayBuffer()), format };
    }
    const r2 = env.DELIVERABLES as R2Bucket | undefined;
    const obj = r2 ? await r2.get(`assets${p}`) : null;
    if (obj && 'body' in obj && obj.body) {
      return { bytes: new Uint8Array(await new Response(obj.body as ReadableStream).arrayBuffer()), format };
    }
  } catch { /* fall through: a signature line is printed instead */ }
  return null;
}

/**
 * Renders the Performing Rights Licence and stores it in R2 at
 * licencePdfKey(order) (the key /dl/ and download-links expect). Repeatable:
 * the same input gives the same bytes and the same key is overwritten. The
 * bytes go to job.outputs.licencePdf for the buyer email (C-06). Throws when
 * the bucket is missing so the webhook retries rather than fulfilling without
 * a licence.
 */
export const licencePdfStep: FulfilmentStep = {
  name: 'licence-pdf',
  repeatable: true,
  async run(job: FulfilmentJob) {
    const { licence, order, ctx } = job;
    if (!licence) return;
    const key = licencePdfKey(order);
    if (!key) throw new Error(`order ${order.id}: no storable licence key`);
    const bucket = ctx.env.DELIVERABLES as WritableBucket | undefined;
    if (!bucket || typeof bucket.put !== 'function') throw new Error('DELIVERABLES bucket is not bound');
    const cfg = ctx.catalogue.licence;
    const bytes = await renderLicencePdf({
      licenceNumber: licence.licence_number,
      musicalTitle: musicalTitleFor(job),
      schoolName: licence.school_name,
      performances: licence.performances,
      // C-17: dates and venue are separate answers; performance_details is the combined text for older orders.
      performanceDates: order.performance_dates,
      performanceVenue: order.performance_venue,
      performanceDetails: order.performance_details,
      issuedAt: licence.issued_at,
      expiresAt: licence.expires_at,
      // Unknown (Wix-era) number: shown as supplied. A school mismatch is standalone: no "Amends" line.
      amendsLicenceNumber: licence.amends_licence_number
        ?? (job.licenceCheck?.result === 'unknown-number' ? job.existingLicenceNumber : null),
      conditions: conditionsFor(job.product, ctx.catalogue),
      business: { legalName: ctx.catalogue.business.legalName, abn: ctx.catalogue.business.abn },
      // The footer's source (settings.contact.email); the website is the template's own.
      contact: { email: ctx.catalogue.contactEmail },
      options: { performanceCount: cfg.performanceCount, includedPerformances: cfg.includedPerformances },
      signature: await loadSignature(cfg.signature, ctx.env),
    });
    await bucket.put(key, bytes, { httpMetadata: { contentType: 'application/pdf' } });
    job.outputs.licencePdfKey = key;
    job.outputs.licencePdf = bytes;
  },
};

// --------------------------------------------------------------- email (C-06)

/** The product's musical title, else its name: what the emails call the purchase. */
const subjectOf = (job: FulfilmentJob) => job.product.musicalTitle || job.product.name;

/** Perusal order: the title of the musical the buyer chose (from the catalogue mapping), else null. */
const perusalTitleOf = (job: FulfilmentJob): string | null =>
  perusalEntry(job.product, job.order.perusal_musical)?.musicalTitle ?? null;

const licenceOf = (job: FulfilmentJob) =>
  job.licence ? { number: job.licence.licence_number, expiresAt: job.licence.expires_at } : null;

/** Stripe's hosted invoice page, or null when there is no invoice yet or Stripe can't be asked. Never throws. */
async function hostedInvoiceUrl(job: FulfilmentJob): Promise<string | null> {
  const { ctx } = job;
  const direct = ctx.invoice?.hosted_invoice_url;
  if (direct) return direct;
  const inv = ctx.session?.invoice;
  if (!inv) return null;
  if (typeof inv === 'object') return inv.hosted_invoice_url ?? null;
  try {
    const got = await ctx.stripe?.invoices.retrieve(inv);
    return got?.hosted_invoice_url ?? null;
  } catch (e) {
    ctx.log?.({ orderId: job.order.id, step: 'buyer-email', outcome: 'invoice_lookup_failed', error: (e as Error).message });
    return null;
  }
}

/**
 * Emails the buyer: links, licence PDF attached, invoice link. Side effect, so
 * recorded once sent; a failed send throws (webhook 500, Stripe retries) and
 * the idempotency key stops Resend sending it twice if the first call landed.
 */
export const buyerEmailStep: FulfilmentStep = {
  name: 'buyer-email',
  async run(job: FulfilmentJob) {
    const { order, ctx } = job;
    const env = ctx.env as EmailEnv;
    const { emails, contactEmail } = emailSettingsOf(ctx.catalogue);
    const licence = licenceOf(job);
    const pdf = job.outputs.licencePdf;
    if (licence && !(pdf instanceof Uint8Array)) throw new Error(`order ${order.id}: licence PDF bytes missing for buyer email`);
    const links = (job.outputs.downloadLinks as DownloadLink[] | undefined) ?? [];
    const expireAt = (job.outputs.downloadLinksExpireAt as string | undefined) ?? '';
    const credit = await issuedCredit(job);
    const mail = renderBuyerEmail({
      orderId: order.id, musical: subjectOf(job), school: order.school_name, licence, links,
      linksExpireAt: expireAt, invoiceUrl: await hostedInvoiceUrl(job),
      promoCode: credit?.code ?? null, promoAmountCents: credit?.amount ?? null,
      perusalMusical: perusalTitleOf(job),
      contactName: order.contact_name, performanceDates: order.performance_dates, performanceVenue: order.performance_venue,
      playlistUrl: playlistFor(job.product),
    }, emails);
    await sendEmail(env, {
      to: order.customer_email, subject: mail.subject, html: mail.html, text: mail.text,
      replyTo: contactEmail || undefined,
      attachments: licence && pdf instanceof Uint8Array
        ? [{ filename: `${licence.number}.pdf`, content: pdf, contentType: 'application/pdf' }] : undefined,
    }, { idempotencyKey: `${order.id}:buyer-email` });
  },
};

/** Tells the owner about the order. Includes buyer details; sent only to the owner. */
export const ownerEmailStep: FulfilmentStep = {
  name: 'owner-email',
  async run(job: FulfilmentJob) {
    const { order, ctx } = job;
    const env = ctx.env as EmailEnv & { OWNER_EMAIL?: string; STRIPE_SECRET_KEY?: string };
    const { emails, contactEmail } = emailSettingsOf(ctx.catalogue);
    const to = (typeof env.OWNER_EMAIL === 'string' && env.OWNER_EMAIL.trim()) || contactEmail;
    const live = ctx.session?.livemode === true || /^(sk|rk)_live_/.test(String(env.STRIPE_SECRET_KEY ?? ''));
    const pi = order.stripe_payment_intent_id;
    const paymentUrl = pi && /^pi_[A-Za-z0-9_]+$/.test(pi)
      ? `https://dashboard.stripe.com/${live ? '' : 'test/'}payments/${pi}` : null;
    const credit = await issuedCredit(job);
    const licenceLabel = job.licence ? `${job.licence.licence_number}.pdf` : null;
    const linked = (job.outputs.downloadLinks as DownloadLink[] | undefined)?.map((l) => l.label).filter((l) => l !== licenceLabel);
    const mail = renderOwnerEmail({
      orderId: order.id, musical: subjectOf(job), productName: job.product.name, school: order.school_name,
      buyerEmail: order.customer_email, performances: order.performances,
      datesAndVenue: order.performance_details?.trim() || null,
      contactName: order.contact_name, performanceDates: order.performance_dates, performanceVenue: order.performance_venue,
      howHeard: howHeardText(order.how_heard, order.how_heard_other, formText(ctx.catalogue.checkoutForm)),
      amountCents: order.amount_total,
      catalogueTotalCents: job.items.reduce((n, i) => n + i.unitAmount * i.quantity, 0),
      licence: licenceOf(job), paymentUrl, perusalMusical: perusalTitleOf(job),
      promoIssued: credit?.code ?? null,
      promoRedeemed: ctx.redeemedPromo ?? null,
      licenceWarning: job.licenceCheck?.result === 'school-mismatch'
        ? `This extra licence quoted ${job.licenceCheck.licenceNumber}, which is on file for "${job.licenceCheck.onFileSchool}", not "${order.school_name}". `
          + 'A standalone licence was issued (it does not amend that licence). Please follow up with the buyer.'
        : null,
      // C-16: what the buyer was actually sent, so an empty product folder is noticed.
      files: job.product.kind === 'licence' ? null : linked ?? null,
      playlistUrl: playlistFor(job.product),
    }, emails);
    await sendEmail(env, { to, subject: mail.subject, html: mail.html, text: mail.text },
      { idempotencyKey: `${order.id}:owner-email` });
  },
};

export const fulfilmentSteps: readonly FulfilmentStep[] = [
  licencePdfStep, downloadLinksStep, perusalCreditStep, buyerEmailStep, ownerEmailStep,
];
