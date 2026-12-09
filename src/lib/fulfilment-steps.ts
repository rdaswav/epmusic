// The ordered fulfilment steps the webhook runs after payment. Each task adds
// its step here, in this order:
//   C-05 licence PDF       (repeatable: builds the PDF into job.outputs and
//                           stores it in R2 at links.licencePdfKey(order))
//   C-04 download-links    (repeatable: signs fresh links into job.outputs.downloadLinks)
//   C-06 buyer-email, owner-email (side effects: recorded once sent)
//   C-07 perusal-credit    (side effect: Stripe promotion code, before buyer-email)
// The interface is FulfilmentStep in ./fulfilment.ts.
import type { FulfilmentJob, FulfilmentStep } from './fulfilment';
import type { Catalogue, CatalogueProduct } from './catalogue';
import type { LicenceRow, OrderRow } from './db';
import { playlistFor } from './playlist';
import { renderLicencePdf, type LicencePdfInput } from './licence-pdf';
import type { R2Bucket } from './r2';
import { issuedCredit, issuedCredits, perusalCreditStep } from './perusal';
import {
  emailSettingsOf, renderBuyerEmail, renderCartBuyerEmail, renderCartOwnerEmail, renderOwnerEmail, sendEmail,
  type CartMailItem, type EmailAttachment, type EmailEnv,
} from './email';
import { renderReceipt } from './receipt';
import type { ChoreoOffer } from './email';
import { formText, howHeardText, isState, stateOptionLabel } from './checkout-form';
import { licencePdfKey, licencePdfKeyFor, linkExpiry, perusalEntry, signDownloadLinks, type DownloadLink, type LinkEnv } from './links';

/** What download-links puts in job.outputs (read by C-06). */
export interface DownloadLinkOutputs {
  downloadLinks: DownloadLink[];
  /** ISO-8601 UTC expiry shared by every link in this run. */
  downloadLinksExpireAt: string;
  /** C-20 carts: the links of each product line (job.lines order). */
  lineLinks?: DownloadLink[][];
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
    const log = (f: Record<string, unknown>) => job.ctx.log?.({ orderId: job.order.id, step: 'download-links', ...f });
    if (isCart(job)) {
      // C-20: links per product line, each package's own licence PDF with it.
      const lineLinks = await signCartLinks(job, env, now, { log, storedPdfs: storedLicencePdfs(job) });
      const out: DownloadLinkOutputs = {
        downloadLinks: lineLinks.flat(),
        downloadLinksExpireAt: new Date(linkExpiry(env, now) * 1000).toISOString(),
        lineLinks,
      };
      Object.assign(job.outputs, out);
      return;
    }
    const lic = licencePdfKey(job.order);
    const stored = lic !== null && job.outputs.licencePdfKey === lic ? true : undefined;
    const links = await signDownloadLinks(job.order, job.product, env, now, { licencePdf: stored, log });
    const out: DownloadLinkOutputs = {
      downloadLinks: links,
      downloadLinksExpireAt: new Date(linkExpiry(env, now) * 1000).toISOString(),
    };
    Object.assign(job.outputs, out);
  },
};

/** C-20: an order with more than one product line. A single-product order (cart of one included) takes the old path. */
export const isCart = (job: Pick<FulfilmentJob, 'lines'>) => (job.lines?.length ?? 0) > 1;

/** Licence PDFs the licence-pdf step stored in this run, by licence number. */
function storedLicencePdfs(job: FulfilmentJob): Map<string, Uint8Array> {
  const m = job.outputs.licencePdfs;
  return m instanceof Map ? m as Map<string, Uint8Array> : new Map();
}

/** One line with the product's links signed: the same rule as a single-product order, with this line's musical and licence. */
export function lineOrder(order: OrderRow, line: { musical: string | null; licence: { licence_number: string } | null }): OrderRow {
  return { ...order, perusal_musical: line.musical, licence_number: line.licence?.licence_number ?? null };
}

/**
 * Signed links for each line of a cart, in line order: the product's deliverables (deliverableKeys with the line's
 * musical) then that line's licence PDF. `storedPdfs` (this run's licence-pdf output) avoids an R2 lookup; a licence
 * not in it is linked when DELIVERABLES has it (a resend).
 */
export async function signCartLinks(
  job: Pick<FulfilmentJob, 'order' | 'lines'>, env: LinkEnv, now: Date,
  opts: { log?: (f: Record<string, unknown>) => void; storedPdfs?: Map<string, Uint8Array> } = {},
): Promise<DownloadLink[][]> {
  const out: DownloadLink[][] = [];
  for (const line of job.lines ?? []) {
    const stored = line.licence && opts.storedPdfs?.has(line.licence.licence_number) ? true : undefined;
    out.push(await signDownloadLinks(lineOrder(job.order, line), line.product, env, now, { licencePdf: stored, log: opts.log }));
  }
  return out;
}

// ---------------------------------------------------------------- licence-pdf

type WritableBucket = R2Bucket & {
  put(key: string, value: Uint8Array, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
};
type AssetsBinding = { fetch(req: Request): Promise<Response> };

/** Musical title for a licence: the product's own, else any product of the same musical slug. */
function musicalTitleFor(product: CatalogueProduct, licence: LicenceRow | null, catalogue: Catalogue): string {
  if (product.musicalTitle) return product.musicalTitle;
  const slug = licence?.musical_slug;
  if (!slug) return '';
  const p = Object.values(catalogue.products).find((x) => x.musical === slug && x.musicalTitle);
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
    const { order, ctx } = job;
    // C-20: one licence per package (job.lines); a single-product order has at most job.licence.
    const pairs: { product: CatalogueProduct; licence: LicenceRow }[] = isCart(job)
      ? (job.lines ?? []).flatMap((l) => (l.licence ? [{ product: l.product, licence: l.licence }] : []))
      : job.licence ? [{ product: job.product, licence: job.licence }] : [];
    if (!pairs.length) return;
    const bucket = ctx.env.DELIVERABLES as WritableBucket | undefined;
    if (!bucket || typeof bucket.put !== 'function') throw new Error('DELIVERABLES bucket is not bound');
    const pdfs = new Map<string, Uint8Array>();
    const signature = await loadSignature(ctx.catalogue.licence.signature, ctx.env);
    const cart = isCart(job);
    for (const { product, licence } of pairs) {
      // A single-product order keeps its one key, licencePdfKey(order).
      const key = cart ? licencePdfKeyFor(order.id, licence.licence_number) : licencePdfKey(order);
      if (!key) throw new Error(`order ${order.id}: no storable licence key`);
      const bytes = await renderLicence(job, product, licence, signature);
      await bucket.put(key, bytes, { httpMetadata: { contentType: 'application/pdf' } });
      pdfs.set(licence.licence_number, bytes);
      if (!cart || (job.licence && licence.licence_number === job.licence.licence_number)) {
        // The order's first licence: where single-product readers (buyer email, download-links) look.
        job.outputs.licencePdfKey = key;
        job.outputs.licencePdf = bytes;
      }
    }
    job.outputs.licencePdfs = pdfs;
  },
};

/** One licence PDF: the product's musical and the conditions, this licence's number, performances and dates. */
async function renderLicence(
  job: FulfilmentJob, product: CatalogueProduct, licence: LicenceRow, signature: LicencePdfInput['signature'],
): Promise<Uint8Array> {
  const { order, ctx } = job;
  const cfg = ctx.catalogue.licence;
  return renderLicencePdf({
    licenceNumber: licence.licence_number,
    musicalTitle: musicalTitleFor(product, licence, ctx.catalogue),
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
    conditions: conditionsFor(product, ctx.catalogue),
    business: { legalName: ctx.catalogue.business.legalName, abn: ctx.catalogue.business.abn },
    // The footer's source (settings.contact.email); the website is the template's own.
    contact: { email: ctx.catalogue.contactEmail },
    options: { performanceCount: cfg.performanceCount, includedPerformances: cfg.includedPerformances },
    signature,
  });
}

// --------------------------------------------------------------- email (C-06)

const DEFAULT_SITE = 'https://www.epmusic.com.au';
const siteOf = (job: FulfilmentJob): string => {
  const s = (job.ctx.env as { SITE_URL?: unknown }).SITE_URL;
  return (typeof s === 'string' && /^https?:\/\//.test(s.trim()) ? s.trim() : DEFAULT_SITE).replace(/\/+$/, '');
};

/** Issue #34: the workshops page address for a school in Victoria, else null (the state is the buyer's own answer). */
export const workshopsUrlFor = (job: FulfilmentJob): string | null => (job.order.state === 'vic' ? `${siteOf(job)}/workshops` : null);

/**
 * Issue #34: for each musical in the order (by its package) whose choreography video is on sale and not already in
 * the order, the choreography product page. Titles and addresses come from the catalogue only.
 */
export function choreoOffersFor(job: FulfilmentJob): ChoreoOffer[] {
  const products = isCart(job) ? (job.lines ?? []).map((l) => l.product) : [job.product];
  const bought = new Set(products.filter((p) => p.kind === 'choreography').map((p) => p.musical));
  const out: ChoreoOffer[] = [];
  for (const p of products) {
    if (p.kind !== 'package' || !p.musical || bought.has(p.musical) || out.some((o) => o.musical === p.musicalTitle)) continue;
    const choreo = Object.values(job.ctx.catalogue.products).find((c) => c.kind === 'choreography' && c.musical === p.musical && c.available);
    if (choreo) out.push({ musical: p.musicalTitle || p.name, url: `${siteOf(job)}/product-page/${encodeURIComponent(choreo.sku)}/` });
  }
  return out;
}

/**
 * C-23: the receipt PDF for the buyer email, or null. The receipt is a courtesy: if it cannot be built, the email
 * still goes with the licence and links (the failure is logged, never thrown).
 */
async function receiptAttachment(job: FulfilmentJob): Promise<EmailAttachment | null> {
  const { order, ctx } = job;
  try {
    const stripeInvoice = ctx.invoice ?? (typeof ctx.session?.invoice === 'object' ? ctx.session.invoice : null);
    const numbers = (job.lines?.length ? job.lines.map((l) => l.licence?.licence_number) : [job.licence?.licence_number])
      .filter((n): n is string => !!n);
    const { filename, bytes } = await renderReceipt({
      order, items: job.items, catalogue: ctx.catalogue, licenceNumbers: numbers,
      invoiceNumber: stripeInvoice?.number ?? null, now: ctx.now?.() ?? new Date(),
    });
    return { filename, content: bytes, contentType: 'application/pdf' };
  } catch (e) {
    ctx.log?.({ orderId: order.id, step: 'buyer-email', outcome: 'receipt_failed', error: (e as Error).message });
    return null;
  }
}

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
    if (isCart(job)) return cartBuyerEmail(job);
    const { order, ctx } = job;
    const env = ctx.env as EmailEnv;
    const { emails, contactEmail } = emailSettingsOf(ctx.catalogue);
    const licence = licenceOf(job);
    const pdf = job.outputs.licencePdf;
    if (licence && !(pdf instanceof Uint8Array)) throw new Error(`order ${order.id}: licence PDF bytes missing for buyer email`);
    const links = (job.outputs.downloadLinks as DownloadLink[] | undefined) ?? [];
    const expireAt = (job.outputs.downloadLinksExpireAt as string | undefined) ?? '';
    const credit = await issuedCredit(job);
    const receipt = await receiptAttachment(job);
    const mail = renderBuyerEmail({
      orderId: order.id, musical: subjectOf(job), school: order.school_name, licence, links,
      linksExpireAt: expireAt, invoiceUrl: await hostedInvoiceUrl(job),
      promoCode: credit?.code ?? null, promoAmountCents: credit?.amount ?? null,
      perusalMusical: perusalTitleOf(job),
      contactName: order.contact_name, performanceDates: order.performance_dates, performanceVenue: order.performance_venue,
      playlistUrl: playlistFor(job.product), isPackage: job.product.kind === 'package',
      workshopsUrl: workshopsUrlFor(job), choreoOffers: choreoOffersFor(job),
    }, emails);
    await sendEmail(env, {
      to: order.customer_email, subject: mail.subject, html: mail.html, text: mail.text,
      replyTo: contactEmail || undefined,
      attachments: (() => {
        const all: EmailAttachment[] = [];
        if (licence && pdf instanceof Uint8Array) all.push({ filename: `${licence.number}.pdf`, content: pdf, contentType: 'application/pdf' });
        if (receipt) all.push(receipt);
        return all.length ? all : undefined;
      })(),
    }, { idempotencyKey: `${order.id}:buyer-email` });
  },
};

/** Tells the owner about the order. Includes buyer details; sent only to the owner. */
export const ownerEmailStep: FulfilmentStep = {
  name: 'owner-email',
  async run(job: FulfilmentJob) {
    if (isCart(job)) return cartOwnerEmail(job);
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
      state: isState(order.state) ? stateOptionLabel(order.state, formText(ctx.catalogue.checkoutForm)) : null,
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

// ------------------------------------------------------- C-20: carts (several products in one order)

/**
 * Resend accepts up to 40 MB per email including attachments (after base64, which adds a third). A licence PDF is
 * a few KB, so this cap (raw bytes, all licences together) is never reached by a real order; above it the buyer
 * email fails loudly (and Stripe retries) instead of being refused by Resend.
 */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

/** The licence PDFs of a cart, one per licence line, in line order. Throws when one is missing. */
function cartAttachments(job: FulfilmentJob): EmailAttachment[] {
  const pdfs = storedLicencePdfs(job);
  const out: EmailAttachment[] = [];
  for (const l of job.lines ?? []) {
    if (!l.licence) continue;
    const pdf = pdfs.get(l.licence.licence_number);
    if (!(pdf instanceof Uint8Array)) throw new Error(`order ${job.order.id}: licence PDF bytes missing for buyer email`);
    out.push({ filename: `${l.licence.licence_number}.pdf`, content: pdf, contentType: 'application/pdf' });
  }
  const total = out.reduce((n, a) => n + a.content.byteLength, 0);
  if (total > MAX_ATTACHMENT_BYTES) throw new Error(`order ${job.order.id}: licence attachments too large (${total} bytes)`);
  return out;
}

/** What the emails say about each line of a cart (links from this run's download-links output). */
async function cartMailItems(job: FulfilmentJob): Promise<CartMailItem[]> {
  const lineLinks = (job.outputs.lineLinks as DownloadLink[][] | undefined) ?? [];
  const credits = await issuedCredits(job);
  return (job.lines ?? []).map((l, i) => {
    const credit = l.product.kind === 'perusal' ? credits.get(l.musical ?? '') : undefined;
    return {
      productName: l.product.name,
      musical: l.product.musicalTitle,
      performances: l.product.kind === 'package' ? l.licence?.performances ?? l.performances : null,
      licence: l.licence ? { number: l.licence.licence_number, expiresAt: l.licence.expires_at } : null,
      perusalMusical: perusalEntry(l.product, l.musical)?.musicalTitle ?? null,
      playlistUrl: playlistFor(l.product),
      links: lineLinks[i] ?? [],
      promoCode: credit?.code ?? null,
      promoAmountCents: credit?.amount ?? null,
    };
  });
}

/** One buyer email for the whole cart: a section per product, every licence attached. Same step and key as before. */
async function cartBuyerEmail(job: FulfilmentJob): Promise<void> {
  const { order, ctx } = job;
  const env = ctx.env as EmailEnv;
  const { emails, contactEmail } = emailSettingsOf(ctx.catalogue);
  const attachments = cartAttachments(job);
  const receipt = await receiptAttachment(job);
  if (receipt) attachments.push(receipt);
  const mail = renderCartBuyerEmail({
    orderId: order.id, school: order.school_name, contactName: order.contact_name,
    performanceDates: order.performance_dates, performanceVenue: order.performance_venue,
    items: await cartMailItems(job),
    linksExpireAt: (job.outputs.downloadLinksExpireAt as string | undefined) ?? '',
    invoiceUrl: await hostedInvoiceUrl(job),
    workshopsUrl: workshopsUrlFor(job), choreoOffers: choreoOffersFor(job),
  }, emails);
  await sendEmail(env, {
    to: order.customer_email, subject: mail.subject, html: mail.html, text: mail.text,
    replyTo: contactEmail || undefined, attachments: attachments.length ? attachments : undefined,
  }, { idempotencyKey: `${order.id}:buyer-email` });
}

/** One owner email for the whole cart: the answers once, then every line with its licence, codes and files. */
async function cartOwnerEmail(job: FulfilmentJob): Promise<void> {
  const { order, ctx } = job;
  const env = ctx.env as EmailEnv & { OWNER_EMAIL?: string; STRIPE_SECRET_KEY?: string };
  const { emails, contactEmail } = emailSettingsOf(ctx.catalogue);
  const to = (typeof env.OWNER_EMAIL === 'string' && env.OWNER_EMAIL.trim()) || contactEmail;
  const live = ctx.session?.livemode === true || /^(sk|rk)_live_/.test(String(env.STRIPE_SECRET_KEY ?? ''));
  const pi = order.stripe_payment_intent_id;
  const paymentUrl = pi && /^pi_[A-Za-z0-9_]+$/.test(pi)
    ? `https://dashboard.stripe.com/${live ? '' : 'test/'}payments/${pi}` : null;
  const items = (await cartMailItems(job)).map((it, i) => {
    const l = job.lines![i];
    const licenceLabel = l.licence ? `${l.licence.licence_number}.pdf` : null;
    // C-16: what the buyer was actually sent, so an empty product folder is noticed.
    return { ...it, files: l.product.kind === 'licence' ? null : it.links.map((x) => x.label).filter((x) => x !== licenceLabel) };
  });
  const mail = renderCartOwnerEmail({
    orderId: order.id, school: order.school_name, buyerEmail: order.customer_email,
    contactName: order.contact_name,
    state: isState(order.state) ? stateOptionLabel(order.state, formText(ctx.catalogue.checkoutForm)) : null,
    howHeard: howHeardText(order.how_heard, order.how_heard_other, formText(ctx.catalogue.checkoutForm)),
    performanceDates: order.performance_dates, performanceVenue: order.performance_venue,
    datesAndVenue: order.performance_details?.trim() || null,
    amountCents: order.amount_total,
    catalogueTotalCents: job.items.reduce((n, i) => n + i.unitAmount * i.quantity, 0),
    paymentUrl, promoRedeemed: ctx.redeemedPromo ?? null, items,
  }, emails);
  await sendEmail(env, { to, subject: mail.subject, html: mail.html, text: mail.text },
    { idempotencyKey: `${order.id}:owner-email` });
}

export const fulfilmentSteps: readonly FulfilmentStep[] = [
  licencePdfStep, downloadLinksStep, perusalCreditStep, buyerEmailStep, ownerEmailStep,
];
