// Transactional email via Resend (C-06): sending, wording defaults and rendering.
// Pure module: only type imports from other local files, so the sample script
// (scripts/sample-email.mjs) can load it directly under Node.
//
// The wording below is new transactional text, not site copy. The client can
// override each line in Site settings > Order emails (optional `emails`
// object); the defaults in EMAIL_TEXT apply to any field left empty. Needs
// client approval with the H2-06 samples.
import type { Catalogue } from './catalogue';

export const RESEND_URL = 'https://api.resend.com/emails';
/**
 * Send URL. TEST ONLY override (C-10): RESEND_API_BASE + "/emails" is used
 * only when RESEND_API_KEY starts with "re_test_" (real keys are
 * "re_<8 chars>_<24 chars>", so they never match) and the base is http(s)
 * without credentials. Anything else gets the real Resend URL.
 */
export function resendUrl(env: { RESEND_API_KEY?: unknown; RESEND_API_BASE?: unknown }, fallback: string = RESEND_URL): string {
  const key = typeof env.RESEND_API_KEY === 'string' ? env.RESEND_API_KEY.trim() : '';
  if (!key.startsWith('re_test_') || typeof env.RESEND_API_BASE !== 'string') return fallback;
  try {
    const u = new URL(env.RESEND_API_BASE.trim());
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password) return fallback;
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}/emails`;
  } catch {
    return fallback;
  }
}

export const DEFAULT_FROM = 'EPmusic <orders@epmusic.com.au>';

/** Wording defaults. Placeholders: {musical} {school} {licenceNumber} {expiryDate} {orderId} {linksExpiry} {promoCode} {creditAmount}. */
export const EMAIL_TEXT = {
  buyerSubject: 'Your EPmusic order: {musical}',
  buyerIntro: 'Thank you for your order of {musical}.',
  buyerLinksNote: 'Your download links are below. They work until {linksExpiry}. If you need new links after that, reply to this email.',
  buyerLicenceNote: 'Your Performing Rights Licence {licenceNumber} is attached as a PDF. It is valid until {expiryDate}.',
  buyerInvoiceNote: 'Your invoice is available here:',
  buyerInvoiceFallback: 'Stripe will email your invoice separately.',
  // C-19: choreography purchases get their YouTube playlist before the download links. New wording needing client approval.
  buyerPlaylistLabel: 'Watch your choreography videos',
  buyerPlaylistNote: 'Your choreography videos are in this playlist. Please keep the link to your school.',
  buyerPromoNote: 'Your {creditAmount} credit code is {promoCode}. Enter it at checkout when you buy a complete musical package.',
  buyerSignoff: 'Warmest wishes,\nElisa\nEPmusic',
  // Issue #45: Elisa's own template (2026-12-06), no emojis. Google Drive is not used: the links stay on the site's own address.
  buyerGreeting: 'Hi {contactName},',
  buyerGreetingNoName: 'Hello,',
  buyerPackageIntro: 'I’m thrilled to send you the complete musical package for {musical} by EPmusic! Below are all your core resources to get your production underway:',
  buyerPackageIncludes: 'Includes: script, sheet music, audio tracks, cover art, and digital backdrops.',
  buyerFollowNote: 'Follow us for tips, behind-the-scenes fun, and updates from other schools producing EPmusic shows:',
  buyerFollowChannels: 'Instagram: @epmusicmusicals\nFacebook: EPmusic',
  buyerHowFoundNote: 'And if you have a moment, we’d love to know how you found out about us!',
  buyerClosingNote: 'Wishing you all the very best for an amazing production!',
  // Issue #34: bonus blocks, Elisa's own wording from her draft email (2026-12-02), plain text. Editable in Site settings > Order emails.
  buyerWorkshopsNote: 'For schools located in Victoria, we offer choreography and performance direction workshops to support and enhance your production experience.',
  buyerChoreoNote: 'Choreography for {musical} is available as a video resource and may be purchased at any time.',
  buyerShowDetailsNote: 'Please let us know your production dates and venue once you have them (this is a requirement of your performing rights licence). And feel free to send through photos, updates, or feedback anytime!',
  buyerHelpNote: "We’re just an email away if you need support with your production - whether it’s a quick question or something more involved, we’re here to help!",
  resendSubject: 'Your EPmusic download links: {musical}',
  resendIntro: 'Here are new download links for your order of {musical}.',
  ownerSubject: 'New order {orderId}: {musical} for {school}',
  labels: {
    // Issue #45: bold headings, Elisa's wording.
    headCore: 'CORE MATERIALS', headPackage: 'Full Production Package', headChoreo: 'Choreography Videos',
    headLicence: 'Performing Rights Licence', headHelp: 'Need a hand?', headShow: 'Share Your Show Details',
    headStay: 'Stay in Touch & Get Inspired',
    musical: 'Musical', product: 'Product', school: 'School', licenceNumber: 'Licence number', validUntil: 'Valid until',
    order: 'Order', buyer: 'Buyer email', performances: 'Performances', datesAndVenue: 'Dates and venue',
    amount: 'Amount paid', discount: 'Promotion code discount', payment: 'Stripe payment', noPayment: 'not recorded yet',
    promoIssued: 'Perusal credit code issued', perusalMusical: 'Perusal script for', promoRedeemed: 'Perusal credit code redeemed', licenceCheck: 'LICENCE CHECK',
    files: 'Files sent', noFiles: 'none', playlist: 'Choreography playlist',
    // C-17: answers to the checkout questions.
    contactPerson: 'Contact person', state: 'State or territory', howHeard: 'How they heard about us', performanceDates: 'Performance dates', performanceVenue: 'Performance venue',
  },
} as const;

export type EmailTextKey = Exclude<keyof typeof EMAIL_TEXT, 'labels'>;
export type EmailSettings = Partial<Record<string, string | null>>;

/** Settings reach the Worker through the generated catalogue (scripts/build-catalogue.mjs). */
export function emailSettingsOf(c: Pick<Catalogue, 'emails' | 'contactEmail'>): { emails: EmailSettings; contactEmail: string } {
  return { emails: c.emails ?? {}, contactEmail: c.contactEmail ?? '' };
}

// ------------------------------------------------------------------ helpers

export const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Replaces {name} with vars[name]; unknown placeholders are left as written. */
export function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (Object.hasOwn(vars, k) ? vars[k] : m));
}

export function wording(settings: EmailSettings | undefined, key: EmailTextKey): string {
  const v = settings?.[key];
  return typeof v === 'string' && v.trim() ? v.trim() : EMAIL_TEXT[key];
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

export function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Australia/Sydney' }).format(d);
}

/** "$50" for whole dollars, else "$49.50". */
export function formatAudShort(cents: number): string {
  return cents % 100 === 0 ? `$${cents / 100}` : formatAud(cents);
}

export function formatAud(cents: number): string {
  return new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(cents / 100);
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// ------------------------------------------------------------------ sending

export class EmailConfigError extends Error {}
export class EmailSendError extends Error {
  status: number;
  constructor(status: number, detail: string) {
    super(`Resend responded ${status}: ${detail}`);
    this.status = status;
  }
}

export interface EmailEnv { RESEND_API_KEY?: string; EMAIL_FROM?: string; /** Test-only, guarded in test-overrides.ts. */ RESEND_API_BASE?: string; [k: string]: unknown }
export interface EmailAttachment { filename: string; content: Uint8Array; contentType: string }
export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  attachments?: EmailAttachment[];
}

/** Posts one message to Resend. Throws on a missing key or any non-2xx so the fulfilment step fails and Stripe retries. */
export async function sendEmail(
  env: EmailEnv, msg: EmailMessage, opts: { idempotencyKey: string; fetch?: typeof fetch },
): Promise<void> {
  const key = typeof env.RESEND_API_KEY === 'string' ? env.RESEND_API_KEY.trim() : '';
  if (!key) throw new EmailConfigError('RESEND_API_KEY is not set');
  if (!msg.to) throw new EmailConfigError('email has no recipient');
  const from = typeof env.EMAIL_FROM === 'string' && env.EMAIL_FROM.trim() ? env.EMAIL_FROM.trim() : DEFAULT_FROM;
  const body: Record<string, unknown> = {
    from, to: [msg.to], subject: oneLine(msg.subject), html: msg.html, text: msg.text,
  };
  if (msg.replyTo) body.reply_to = msg.replyTo;
  if (msg.attachments?.length) {
    body.attachments = msg.attachments.map((a) => ({ filename: a.filename, content: toBase64(a.content), content_type: a.contentType }));
  }
  const res = await (opts.fetch ?? globalThis.fetch)(resendUrl(env), {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', 'idempotency-key': opts.idempotencyKey },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 200);
    throw new EmailSendError(res.status, detail);
  }
}

// ---------------------------------------------------------------- rendering

export type Block =
  | { t: 'p'; text: string }
  | { t: 'h'; text: string }
  | { t: 'kv'; rows: [string, string][] }
  | { t: 'links'; items: { label: string; url: string }[] }
  | { t: 'link'; url: string };

const safeHref = (u: string) => /^https?:\/\//i.test(u);

export function renderBlocks(blocks: Block[]): { html: string; text: string } {
  const S = {
    p: 'margin:0 0 16px 0;',
    a: 'color:#222222;text-decoration:underline;',
    td: 'padding:4px 12px 4px 0;vertical-align:top;',
  };
  const link = (url: string, label: string) =>
    safeHref(url) ? `<a href="${escapeHtml(url)}" style="${S.a}">${escapeHtml(label)}</a>` : escapeHtml(label);
  const html = blocks.map((b) => {
    switch (b.t) {
      case 'h': return `<p style="${S.p}font-weight:bold;"><strong>${escapeHtml(b.text)}</strong></p>`;
      case 'p': return `<p style="${S.p}">${escapeHtml(b.text).replace(/\n/g, '<br>')}</p>`;
      case 'kv':
        return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 16px 0;border-top:1px solid #cccccc;border-bottom:1px solid #cccccc;">${
          b.rows.map(([k, v]) => `<tr><td style="${S.td}color:#555555;">${escapeHtml(k)}</td><td style="${S.td}">${escapeHtml(v)}</td></tr>`).join('')}</table>`;
      case 'links':
        return `<ul style="margin:0 0 16px 0;padding-left:20px;">${b.items.map((i) => `<li style="margin:0 0 6px 0;">${link(i.url, i.label)}</li>`).join('')}</ul>`;
      case 'link': return `<p style="${S.p}">${link(b.url, b.url)}</p>`;
    }
  }).join('');
  const text = blocks.map((b) => {
    switch (b.t) {
      case 'p': return b.text;
      case 'h': return b.text;
      case 'kv': return b.rows.map(([k, v]) => `${k}: ${v}`).join('\n');
      case 'links': return b.items.map((i) => `- ${i.label}: ${i.url}`).join('\n');
      case 'link': return b.url;
    }
  }).join('\n\n') + '\n';
  return {
    html: `<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>` +
      `<body style="margin:0;padding:16px;background:#ffffff;color:#222222;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5;">` +
      `<div style="max-width:600px;margin:0 auto;">${html}</div></body></html>`,
    text,
  };
}

export interface Rendered { subject: string; html: string; text: string }
export interface MailLink { label: string; url: string }

export interface BuyerEmailData {
  orderId: string;
  /** Musical title, else the product name. */
  musical: string;
  school: string;
  licence: { number: string; expiresAt: string } | null;
  links: MailLink[];
  linksExpireAt: string;
  /** Stripe hosted invoice URL, or null when not available yet. */
  invoiceUrl: string | null;
  /** Perusal credit code issued by this order (C-07), with its value in cents. */
  promoCode?: string | null;
  promoAmountCents?: number | null;
  /** Perusal order (C-14): title of the musical whose perusal script was chosen. */
  perusalMusical?: string | null;
  /** C-17: what the buyer typed that is useful to them on the email: the contact person and the performance dates and venue. */
  contactName?: string | null;
  performanceDates?: string | null;
  performanceVenue?: string | null;
  /** Issue #45: a complete musical package order (the warm opening and the package heading apply). */
  isPackage?: boolean;
  /** C-19: the choreography playlist (paid content), shown before the download links. Null for every other product. */
  playlistUrl?: string | null;
  /** Victorian schools only (issue #34): the workshops page address. Null for every other order. */
  workshopsUrl?: string | null;
  /** Musicals in this order whose choreography video can be bought, with the product page address (issue #34). */
  choreoOffers?: ChoreoOffer[];
}

export interface ChoreoOffer { musical: string; url: string }

/** A link shown as its own address (no new wording), without the scheme. */
const bareLink = (url: string): MailLink => ({ label: url.replace(/^https?:\/\//, '').replace(/\/$/, ''), url });

/** Issue #34: the bonus blocks after the licence note: workshops (Victoria only), choreography videos, show details, help. */
function bonusBlocks(
  d: { workshopsUrl?: string | null; choreoOffers?: ChoreoOffer[] }, hasLicence: boolean,
  w: (k: EmailTextKey, v?: Record<string, string>) => string, base: Record<string, string>,
): Block[] {
  const out: Block[] = [];
  if (d.workshopsUrl) out.push({ t: 'p', text: w('buyerWorkshopsNote') }, { t: 'links', items: [bareLink(d.workshopsUrl)] });
  for (const o of d.choreoOffers ?? []) {
    out.push({ t: 'p', text: w('buyerChoreoNote', { ...base, musical: o.musical }) }, { t: 'links', items: [bareLink(o.url)] });
  }
  out.push({ t: 'h', text: EMAIL_TEXT.labels.headHelp }, { t: 'p', text: w('buyerHelpNote') });
  if (hasLicence) out.push({ t: 'h', text: EMAIL_TEXT.labels.headShow }, { t: 'p', text: w('buyerShowDetailsNote') });
  return out;
}

/** The blocks that deliver a choreography playlist: a short note, then one clear link. Empty when there is none. */
function playlistBlocks(url: string | null | undefined, w: (k: EmailTextKey) => string): Block[] {
  if (!url) return [];
  return [{ t: 'p', text: w('buyerPlaylistNote') }, { t: 'links', items: [{ label: w('buyerPlaylistLabel'), url }] }];
}

/** Issue #45: the greeting, by the contact person's name as typed at checkout. */
function greetingBlock(contactName: string | null | undefined, w: (k: EmailTextKey, v?: Record<string, string>) => string, base: Record<string, string>): Block {
  const name = (contactName ?? '').trim();
  return { t: 'p', text: name ? w('buyerGreeting', { ...base, contactName: name }) : w('buyerGreetingNoName') };
}

/** Issue #45: the follow-us block and the closing line, before the sign-off. */
function closingBlocks(w: (k: EmailTextKey) => string): Block[] {
  return [
    { t: 'h', text: EMAIL_TEXT.labels.headStay }, { t: 'p', text: w('buyerFollowNote') }, { t: 'p', text: w('buyerFollowChannels') },
    { t: 'p', text: w('buyerHowFoundNote') }, { t: 'p', text: w('buyerClosingNote') },
  ];
}

interface VarSource {
  orderId: string; musical: string; school: string;
  licence: { number: string; expiresAt: string } | null; linksExpireAt?: string;
  promoCode?: string | null; promoAmountCents?: number | null;
}
function vars(d: VarSource): Record<string, string> {
  return {
    musical: d.musical, school: d.school, orderId: d.orderId,
    licenceNumber: d.licence?.number ?? '', expiryDate: d.licence ? formatDate(d.licence.expiresAt) : '',
    linksExpiry: d.linksExpireAt ? formatDate(d.linksExpireAt) : '',
    promoCode: d.promoCode ?? '', creditAmount: d.promoAmountCents ? formatAudShort(d.promoAmountCents) : '',
  };
}

export function renderBuyerEmail(d: BuyerEmailData, s?: EmailSettings): Rendered {
  const v = vars(d);
  const w = (k: EmailTextKey, o: Record<string, string> = v) => fill(wording(s, k), o);
  const L = EMAIL_TEXT.labels;
  const blocks: Block[] = [greetingBlock(d.contactName, w, v), { t: 'p', text: w(d.isPackage ? 'buyerPackageIntro' : 'buyerIntro') }];
  const rows: [string, string][] = [[L.musical, d.musical], [L.school, d.school]];
  if (d.contactName) rows.push([L.contactPerson, d.contactName]);
  if (d.performanceDates) rows.push([L.performanceDates, d.performanceDates]);
  if (d.performanceVenue) rows.push([L.performanceVenue, d.performanceVenue]);
  if (d.perusalMusical) rows.push([L.perusalMusical, d.perusalMusical]);
  if (d.licence) rows.push([L.licenceNumber, d.licence.number], [L.validUntil, formatDate(d.licence.expiresAt)]);
  blocks.push({ t: 'kv', rows });
  blocks.push({ t: 'h', text: L.headCore });
  if (d.isPackage) blocks.push({ t: 'h', text: L.headPackage }, { t: 'p', text: w('buyerPackageIncludes') });
  if (d.playlistUrl) blocks.push({ t: 'h', text: L.headChoreo });
  blocks.push(...playlistBlocks(d.playlistUrl, w));
  if (d.links.length) blocks.push({ t: 'p', text: w('buyerLinksNote') }, { t: 'links', items: d.links });
  if (d.licence) blocks.push({ t: 'h', text: L.headLicence }, { t: 'p', text: w('buyerLicenceNote') });
  blocks.push(...bonusBlocks(d, !!d.licence, w, v));
  if (d.promoCode) blocks.push({ t: 'p', text: w('buyerPromoNote') });
  if (d.invoiceUrl) blocks.push({ t: 'p', text: w('buyerInvoiceNote') }, { t: 'link', url: d.invoiceUrl });
  else blocks.push({ t: 'p', text: w('buyerInvoiceFallback') });
  blocks.push(...closingBlocks(w));
  blocks.push({ t: 'p', text: w('buyerSignoff') });
  return { subject: w('buyerSubject'), ...renderBlocks(blocks) };
}

export function renderResendEmail(d: Omit<BuyerEmailData, 'invoiceUrl'>, s?: EmailSettings): Rendered {
  const v = vars(d);
  const w = (k: EmailTextKey) => fill(wording(s, k), v);
  const blocks: Block[] = [{ t: 'p', text: w('resendIntro') }, ...playlistBlocks(d.playlistUrl, w)];
  if (d.links.length) blocks.push({ t: 'p', text: w('buyerLinksNote') }, { t: 'links', items: d.links });
  if (d.licence) blocks.push({ t: 'p', text: w('buyerLicenceNote') });
  blocks.push({ t: 'p', text: w('buyerSignoff') });
  return { subject: w('resendSubject'), ...renderBlocks(blocks) };
}

export interface OwnerEmailData {
  orderId: string;
  /** Musical title, else the product name. */
  musical: string;
  productName: string;
  school: string;
  buyerEmail: string;
  performances: number;
  /** Dates and venue as one text: only for orders made before C-17 (which asked one question). */
  datesAndVenue: string | null;
  /** C-17: the answers to the checkout questions. */
  contactName?: string | null;
  /** Already worded, e.g. "Google search" or "Other: a friend". */
  howHeard?: string | null;
  /** The state or territory, as its label (issue #34). */
  state?: string | null;
  performanceDates?: string | null;
  performanceVenue?: string | null;
  amountCents: number;
  /** Sum of the stored items at catalogue prices. */
  catalogueTotalCents: number;
  licence: { number: string; expiresAt: string } | null;
  paymentUrl: string | null;
  /** Perusal order (C-14): title of the musical the buyer chose. */
  perusalMusical?: string | null;
  /** Perusal credit code this order earned (C-07). */
  promoIssued?: string | null;
  /** Perusal credit code this order used, with the discount it gave. */
  promoRedeemed?: { code: string; discountCents: number } | null;
  /** Warning for Elisa, shown first (e.g. an extra licence quoted another school's number). */
  licenceWarning?: string | null;
  /** C-16: names of the product files linked in the buyer email (the bucket listing at that moment). Omitted: no row. */
  files?: string[] | null;
  /** C-19: the choreography playlist the buyer was sent. */
  playlistUrl?: string | null;
}

export function renderOwnerEmail(d: OwnerEmailData, s?: EmailSettings): Rendered {
  const L = EMAIL_TEXT.labels;
  const rows: [string, string][] = [[L.order, d.orderId], [L.product, d.productName], [L.school, d.school]];
  if (d.contactName) rows.push([L.contactPerson, d.contactName]);
  rows.push([L.buyer, d.buyerEmail]);
  if (d.state) rows.push([L.state, d.state]);
  if (d.howHeard) rows.push([L.howHeard, d.howHeard]);
  rows.push([L.performances, String(d.performances)]);
  if (d.performanceDates) rows.push([L.performanceDates, d.performanceDates]);
  if (d.performanceVenue) rows.push([L.performanceVenue, d.performanceVenue]);
  if (!d.performanceDates && !d.performanceVenue && d.datesAndVenue) rows.push([L.datesAndVenue, d.datesAndVenue]);
  rows.push([L.amount, formatAud(d.amountCents)]);
  if (d.amountCents < d.catalogueTotalCents) {
    rows.push([L.discount, `${formatAud(d.catalogueTotalCents - d.amountCents)} (catalogue total ${formatAud(d.catalogueTotalCents)})`]);
  }
  if (d.perusalMusical) rows.push([L.perusalMusical, d.perusalMusical]);
  if (d.licence) rows.push([L.licenceNumber, d.licence.number]);
  if (d.promoIssued) rows.push([L.promoIssued, d.promoIssued]);
  if (d.promoRedeemed) rows.push([L.promoRedeemed, `${d.promoRedeemed.code} (${formatAud(d.promoRedeemed.discountCents)} off)`]);
  if (d.playlistUrl) rows.push([L.playlist, d.playlistUrl]);
  if (d.files) rows.push([L.files, d.files.length ? d.files.join(', ') : L.noFiles]);
  const blocks: Block[] = [];
  if (d.licenceWarning) blocks.push({ t: 'p', text: `${L.licenceCheck}: ${d.licenceWarning}` });
  blocks.push({ t: 'kv', rows });
  if (d.paymentUrl) blocks.push({ t: 'p', text: `${L.payment}:` }, { t: 'link', url: d.paymentUrl });
  else blocks.push({ t: 'p', text: `${L.payment}: ${L.noPayment}` });
  return { subject: fill(wording(s, 'ownerSubject'), vars(d)), ...renderBlocks(blocks) };
}

// ---------------------------------------------------------------- C-20: several products in one order

/** One product of a cart order, as the emails show it. */
export interface CartMailItem {
  productName: string;
  /** The product's musical title, else null. */
  musical: string | null;
  /** Package: the performances its licence covers. */
  performances?: number | null;
  licence?: { number: string; expiresAt: string } | null;
  /** Perusal: the title of the musical chosen. */
  perusalMusical?: string | null;
  playlistUrl?: string | null;
  links: MailLink[];
  /** Perusal: the credit code this line earned, with its value in cents. */
  promoCode?: string | null;
  promoAmountCents?: number | null;
  /** Owner email only: names of the product files linked (C-16). Omitted: no row. */
  files?: string[] | null;
}

/** What the subject lines call a cart: each product's musical title (else its name) once, in order. */
export function cartTitle(items: Pick<CartMailItem, 'musical' | 'productName'>[]): string {
  const seen: string[] = [];
  for (const i of items) {
    const t = i.musical || i.productName;
    if (!seen.includes(t)) seen.push(t);
  }
  return seen.join(', ');
}

export interface CartBuyerEmailData {
  orderId: string;
  school: string;
  contactName?: string | null;
  performanceDates?: string | null;
  performanceVenue?: string | null;
  items: CartMailItem[];
  linksExpireAt: string;
  invoiceUrl: string | null;
  workshopsUrl?: string | null;
  choreoOffers?: ChoreoOffer[];
}

/** The rows that describe one product (existing labels only). */
function itemRows(i: CartMailItem): [string, string][] {
  const L = EMAIL_TEXT.labels;
  const rows: [string, string][] = [[L.product, i.productName]];
  if (i.musical) rows.push([L.musical, i.musical]);
  if (i.performances) rows.push([L.performances, String(i.performances)]);
  if (i.perusalMusical) rows.push([L.perusalMusical, i.perusalMusical]);
  if (i.licence) rows.push([L.licenceNumber, i.licence.number], [L.validUntil, formatDate(i.licence.expiresAt)]);
  return rows;
}

/** Per-item wording: the existing templates, filled with this item's licence and credit code. */
function itemVars(base: Record<string, string>, i: CartMailItem): Record<string, string> {
  return {
    ...base,
    licenceNumber: i.licence?.number ?? '', expiryDate: i.licence ? formatDate(i.licence.expiresAt) : '',
    promoCode: i.promoCode ?? '', creditAmount: i.promoAmountCents ? formatAudShort(i.promoAmountCents) : '',
  };
}

/**
 * The buyer email for an order of several products: the order's details once, then one section per product (its
 * rows, playlist, download links, licence and credit-code notes), then the invoice. Only existing wording is used.
 */
export function renderCartBuyerEmail(d: CartBuyerEmailData, s?: EmailSettings): Rendered {
  const L = EMAIL_TEXT.labels;
  const base = vars({ orderId: d.orderId, musical: cartTitle(d.items), school: d.school, licence: null, linksExpireAt: d.linksExpireAt });
  const w = (k: EmailTextKey, v: Record<string, string> = base) => fill(wording(s, k), v);
  const anyPackage = d.items.some((i) => i.performances);
  const blocks: Block[] = [greetingBlock(d.contactName, w, base), { t: 'p', text: w(anyPackage ? 'buyerPackageIntro' : 'buyerIntro') }];
  const rows: [string, string][] = [[L.school, d.school]];
  if (d.contactName) rows.push([L.contactPerson, d.contactName]);
  if (d.performanceDates) rows.push([L.performanceDates, d.performanceDates]);
  if (d.performanceVenue) rows.push([L.performanceVenue, d.performanceVenue]);
  blocks.push({ t: 'kv', rows });
  blocks.push({ t: 'h', text: L.headCore });
  if (d.items.some((i) => i.links.length)) blocks.push({ t: 'p', text: w('buyerLinksNote') });
  for (const i of d.items) {
    const v = itemVars(base, i);
    blocks.push({ t: 'kv', rows: itemRows(i) });
    if (i.performances) blocks.push({ t: 'h', text: L.headPackage }, { t: 'p', text: w('buyerPackageIncludes') });
    if (i.playlistUrl) blocks.push({ t: 'h', text: L.headChoreo });
    blocks.push(...playlistBlocks(i.playlistUrl, (k) => w(k, v)));
    if (i.links.length) blocks.push({ t: 'links', items: i.links });
    if (i.licence) blocks.push({ t: 'h', text: L.headLicence }, { t: 'p', text: w('buyerLicenceNote', v) });
    if (i.promoCode) blocks.push({ t: 'p', text: w('buyerPromoNote', v) });
  }
  blocks.push(...bonusBlocks(d, d.items.some((i) => i.licence), w, base));
  if (d.invoiceUrl) blocks.push({ t: 'p', text: w('buyerInvoiceNote') }, { t: 'link', url: d.invoiceUrl });
  else blocks.push({ t: 'p', text: w('buyerInvoiceFallback') });
  blocks.push(...closingBlocks(w));
  blocks.push({ t: 'p', text: w('buyerSignoff') });
  return { subject: w('buyerSubject'), ...renderBlocks(blocks) };
}

/** The resend email for an order of several products: fresh links per product, licences attached when stored. */
export function renderCartResendEmail(d: Omit<CartBuyerEmailData, 'invoiceUrl'>, s?: EmailSettings): Rendered {
  const base = vars({ orderId: d.orderId, musical: cartTitle(d.items), school: d.school, licence: null, linksExpireAt: d.linksExpireAt });
  const w = (k: EmailTextKey, v: Record<string, string> = base) => fill(wording(s, k), v);
  const blocks: Block[] = [{ t: 'p', text: w('resendIntro') }];
  if (d.items.some((i) => i.links.length)) blocks.push({ t: 'p', text: w('buyerLinksNote') });
  for (const i of d.items) {
    const v = itemVars(base, i);
    blocks.push({ t: 'kv', rows: itemRows(i) });
    blocks.push(...playlistBlocks(i.playlistUrl, (k) => w(k, v)));
    if (i.links.length) blocks.push({ t: 'links', items: i.links });
    if (i.licence) blocks.push({ t: 'p', text: w('buyerLicenceNote', v) });
  }
  blocks.push({ t: 'p', text: w('buyerSignoff') });
  return { subject: w('resendSubject'), ...renderBlocks(blocks) };
}

export interface CartOwnerEmailData {
  orderId: string;
  school: string;
  buyerEmail: string;
  contactName?: string | null;
  howHeard?: string | null;
  /** The state or territory, as its label (issue #34). */
  state?: string | null;
  performanceDates?: string | null;
  performanceVenue?: string | null;
  datesAndVenue?: string | null;
  amountCents: number;
  catalogueTotalCents: number;
  paymentUrl: string | null;
  promoRedeemed?: { code: string; discountCents: number } | null;
  items: CartMailItem[];
}

/** The owner email for an order of several products: the answers once, then every product with its licence and codes. */
export function renderCartOwnerEmail(d: CartOwnerEmailData, s?: EmailSettings): Rendered {
  const L = EMAIL_TEXT.labels;
  const rows: [string, string][] = [[L.order, d.orderId], [L.school, d.school]];
  if (d.contactName) rows.push([L.contactPerson, d.contactName]);
  rows.push([L.buyer, d.buyerEmail]);
  if (d.state) rows.push([L.state, d.state]);
  if (d.howHeard) rows.push([L.howHeard, d.howHeard]);
  if (d.performanceDates) rows.push([L.performanceDates, d.performanceDates]);
  if (d.performanceVenue) rows.push([L.performanceVenue, d.performanceVenue]);
  if (!d.performanceDates && !d.performanceVenue && d.datesAndVenue) rows.push([L.datesAndVenue, d.datesAndVenue]);
  rows.push([L.amount, formatAud(d.amountCents)]);
  if (d.amountCents < d.catalogueTotalCents) {
    rows.push([L.discount, `${formatAud(d.catalogueTotalCents - d.amountCents)} (catalogue total ${formatAud(d.catalogueTotalCents)})`]);
  }
  if (d.promoRedeemed) rows.push([L.promoRedeemed, `${d.promoRedeemed.code} (${formatAud(d.promoRedeemed.discountCents)} off)`]);
  const blocks: Block[] = [{ t: 'kv', rows }];
  for (const i of d.items) {
    const r: [string, string][] = [[L.product, i.productName]];
    if (i.musical) r.push([L.musical, i.musical]);
    if (i.performances) r.push([L.performances, String(i.performances)]);
    if (i.perusalMusical) r.push([L.perusalMusical, i.perusalMusical]);
    if (i.licence) r.push([L.licenceNumber, i.licence.number]);
    if (i.promoCode) r.push([L.promoIssued, i.promoCode]);
    if (i.playlistUrl) r.push([L.playlist, i.playlistUrl]);
    if (i.files) r.push([L.files, i.files.length ? i.files.join(', ') : L.noFiles]);
    blocks.push({ t: 'kv', rows: r });
  }
  if (d.paymentUrl) blocks.push({ t: 'p', text: `${L.payment}:` }, { t: 'link', url: d.paymentUrl });
  else blocks.push({ t: 'p', text: `${L.payment}: ${L.noPayment}` });
  const v = vars({ orderId: d.orderId, musical: cartTitle(d.items), school: d.school, licence: null });
  return { subject: fill(wording(s, 'ownerSubject'), v), ...renderBlocks(blocks) };
}
