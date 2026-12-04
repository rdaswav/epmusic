// Performing Rights Licence PDF (C-05, redesigned in C-15).
//
// Follows the client's template (deliverables/licence-template/Performing Rights Licence Template.docx):
// the title, the fields block (school, dates of performance, venue, date of issue, with the note about
// missing information), the title of the musical, "Licence issued by EPmusic" with the contact lines,
// then "Conditions of this performing rights licence:" and the numbered conditions.
//
// Look: the Familiar theme's palette (teal header, deep-teal title band, mint field panels, ink text)
// and its EPmusic wordmark (white condensed letters on a near-black block). The site's fonts ship as
// variable WOFF2 (@fontsource-variable), which pdf-lib cannot embed, and no static TTF is available
// offline, so the PDF uses the built-in Times (the site's serif display type, Fraunces) and Helvetica
// (the site's text type, Jost). Nothing is fetched and no font file is needed (Workers-safe).
//
// The licence wording is the client's: the conditions are printed exactly as the licence product holds
// them (only the number tokens are filled, see licence-wording.ts). Only the labels in LICENCE_TEXT are
// ours or the template's. Output depends only on the input (dates come from the issue date), so the
// same input always gives the same bytes.
import {
  PDFDocument, StandardFonts, concatTransformationMatrix, popGraphicsState, pushGraphicsState, rgb,
  type PDFFont, type PDFImage, type PDFPage,
} from 'pdf-lib';
import { fillLicenceWording, normalisePerformances } from './licence-wording.ts';

/** Labels printed on the licence. Template wording first, then the few labels the template has no field for. */
export const LICENCE_TEXT = {
  // From the client's template
  title: 'PERFORMING RIGHTS LICENCE',
  school: 'NAME OF SCHOOL / ORGANISATION:',
  dates: 'DATE/S OF PERFORMANCE/S:',
  venue: 'PERFORMANCE VENUE:',
  issued: 'DATE OF ISSUE:',
  missingNote: '*Any missing information from the table above must be communicated to EPmusic prior to your first performance.',
  musical: 'TITLE OF MUSICAL:',
  issuedBy: 'LICENCE ISSUED BY:',
  email: 'Email address:',
  website: 'Website:',
  conditionsHeading: 'Conditions of this performing rights licence:',
  // Not in the template: the licence needs these (client asked for the number and the expiry date)
  licenceNumber: 'LICENCE NUMBER:',
  expires: 'DATE OF EXPIRY:',
  performances: 'PERFORMANCES LICENSED:',
  amends: 'AMENDS LICENCE:',
  abn: 'ABN',
  signature: 'Signature',
  wordmark: 'EPmusic',
  page: 'Page',
  of: 'of',
} as const;

/** The website printed on the licence unless the input gives one (the template's own value). */
export const LICENCE_WEBSITE = 'www.epmusic.com.au';

export interface LicencePdfInput {
  licenceNumber: string;
  /** Blank when unknown (e.g. an extra licence for a Wix-era number): the field is left blank. */
  musicalTitle: string;
  schoolName: string;
  /** Performances this licence covers (what the buyer paid for). Drives the number words in the conditions. */
  performances: number;
  /** C-17: the two answers the buyer gave at checkout. A blank line is printed for one that is missing. */
  performanceDates?: string | null;
  performanceVenue?: string | null;
  /** Dates and venue as one text, from orders made before C-17 asked them separately. Used only when neither separate answer is present. */
  performanceDetails?: string | null;
  /** ISO-8601; also becomes the PDF creation and modification date. */
  issuedAt: string;
  /** ISO-8601. */
  expiresAt: string;
  /** Set for an amended (additional) licence. */
  amendsLicenceNumber?: string | null;
  /** From the licence product; may hold {PERFORMANCES} / {TIMES} / {NUMBER} tokens. */
  conditions: readonly string[];
  business: { legalName: string; abn?: string };
  /** Printed under "Licence issued by". Email comes from settings.contact.email (the footer's source). */
  contact?: { email?: string | null; website?: string | null };
  options: {
    /** Print a "performances licensed" line. */
    performanceCount: boolean;
    /** Used for the number words when `performances` is missing or invalid. Default 2. */
    includedPerformances?: number;
  };
  /** Embedded above the signature line when present. */
  signature?: { bytes: Uint8Array; format: 'png' | 'jpg' } | null;
}

/** A drawn piece of text, in PDF points with the origin at the bottom left (for layout checks). */
export interface DrawnText { page: number; text: string; x: number; y: number; width: number; size: number }
export interface LicenceLayout { pages: number; texts: DrawnText[] }

// ---- page geometry (A4 portrait, points)
export const PAGE_W = 595.28;
export const PAGE_H = 841.89;
export const MARGIN = 48;
export const BOTTOM = 62;                 // nothing but the footer is drawn below this
const FOOTER_Y = 30;
const TEXT_W = PAGE_W - MARGIN * 2;
const PAD = 12;                           // inside the field panels
export const LABEL_W = 186;
const VALUE_X = MARGIN + PAD + LABEL_W;
const VALUE_W = MARGIN + TEXT_W - PAD - VALUE_X;
const LEAD = 14;
const HEAD_H = 56;
const TITLE_H = 50;
const SLIM_H = 34;
export const MAX_PAGES = 2;
/** Longest text (characters) printed for one buyer-entered field; Stripe allows fewer, forms 500. */
export const MAX_FIELD_CHARS = 600;

// ---- Familiar theme (src/themes/familiar.css)
const hex = (h: string) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
export const C = {
  header: hex('#2b7c74'),       // --color-header
  band: hex('#0f4a49'),         // --color-band
  mint: hex('#a3cdb3'),         // --color-mint
  surface: hex('#eef5f1'),      // --color-surface
  line: hex('#d9e6df'),         // --color-line
  border: hex('#6f8b80'),       // --color-border
  ink: hex('#1b2422'),          // --color-text
  muted: hex('#4c5a57'),        // --color-text-muted
  label: hex('#297a72'),        // --color-label
  accent: hex('#0f4a49'),       // --color-accent
  wordmarkBg: hex('#111111'),   // --color-wordmark-bg
  white: hex('#ffffff'),
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'];

/** "23 November 2026", in UTC so the text does not depend on the server's zone. */
export function formatLicenceDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** The licence's performance count: the licence's own, else the included count, else the standard two. */
export function licencePerformanceCount(input: Pick<LicencePdfInput, 'performances' | 'options'>): number {
  return normalisePerformances(input.performances >= 1 ? input.performances : input.options.includedPerformances);
}

/** Condition text as printed: the product's wording with the number words for this licence filled in. */
export function conditionText(c: string, performances: unknown): string {
  return fillLicenceWording(c, performances);
}

const charsets = new WeakMap<PDFFont, Set<number>>();
function charset(font: PDFFont): Set<number> {
  let s = charsets.get(font);
  if (!s) { s = new Set(font.getCharacterSet()); charsets.set(font, s); }
  return s;
}

/**
 * Makes text encodable in the font's WinAnsi set without throwing: whitespace
 * runs become one space, accents are dropped when only the base letter is
 * encodable, everything else becomes "?".
 */
export function winAnsiSafe(text: string, font: PDFFont): string {
  const set = charset(font);
  let out = '';
  for (const ch of String(text).replace(/\s+/g, ' ')) {
    const cp = ch.codePointAt(0)!;
    if (set.has(cp)) { out += ch; continue; }
    const base = ch.normalize('NFKD').replace(/[̀-ͯ]/g, '');
    out += [...base].every((c) => set.has(c.codePointAt(0)!)) && base ? base : '?';
  }
  return out;
}

/** Minimal font interface for wrapping (a pdf-lib font satisfies it). */
export interface Measure { widthOfTextAtSize(text: string, size: number): number }

/** Wraps `text` into lines no wider than `width`; a single over-wide word is broken. Never returns zero lines. */
export function wrapText(text: string, font: Measure, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  const fits = (s: string) => font.widthOfTextAtSize(s, size) <= width;
  for (const word of text.split(' ')) {
    if (!word) continue;
    const next = line ? `${line} ${word}` : word;
    if (fits(next)) { line = next; continue; }
    if (line) { lines.push(line); line = ''; }
    let rest = word;
    while (!fits(rest)) {           // a single word wider than the column
      let n = rest.length - 1;
      while (n > 1 && !fits(rest.slice(0, n))) n--;
      lines.push(rest.slice(0, n));
      rest = rest.slice(n);
    }
    line = rest;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

/** Buyer-entered text cut to MAX_FIELD_CHARS, with an ellipsis when it was cut. */
export function limitField(text: string): string {
  const t = String(text).replace(/\s+/g, ' ').trim();
  return t.length > MAX_FIELD_CHARS ? `${t.slice(0, MAX_FIELD_CHARS - 1).trimEnd()}…` : t;
}

/**
 * The EPmusic wordmark: white condensed letters on the near-black block (--font-wordmark is Oswald), top left at (x, top).
 * Shared by the licence and the invoice PDFs. Returns where the word was drawn (for the layout tests).
 */
export function drawWordmark(page: PDFPage, sansBold: PDFFont, x: number, top: number, h: number, size: number): Omit<DrawnText, 'page'> {
  const word = winAnsiSafe(LICENCE_TEXT.wordmark, sansBold);
  const SQUEEZE = 0.84;                                   // Helvetica Bold set narrow, for Oswald's condensed look
  const w = sansBold.widthOfTextAtSize(word, size) * SQUEEZE;
  const padX = h * 0.38;
  page.drawRectangle({ x, y: top - h, width: w + padX * 2, height: h, color: C.wordmarkBg });
  const base = top - h / 2 - size * 0.35;
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(SQUEEZE, 0, 0, 1, x + padX, 0));
  page.drawText(word, { x: 0, y: base, size, font: sansBold, color: C.white });
  page.pushOperators(popGraphicsState());
  return { text: word, x: x + padX, y: base, width: w, size };
}

export async function renderLicencePdf(input: LicencePdfInput): Promise<Uint8Array> {
  return (await renderLicencePdfWithLayout(input)).bytes;
}

/** Renders the PDF and reports where every piece of text was drawn (used by the layout tests). */
export async function renderLicencePdfWithLayout(input: LicencePdfInput): Promise<{ bytes: Uint8Array; layout: LicenceLayout }> {
  const issued = new Date(input.issuedAt);
  const stamp = Number.isNaN(issued.getTime()) ? new Date(0) : issued;
  const count = licencePerformanceCount(input);

  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setTitle(`Performing Rights Licence ${input.licenceNumber}`);
  doc.setProducer('EPmusic');
  doc.setCreator('EPmusic');
  doc.setCreationDate(stamp);
  doc.setModificationDate(stamp);

  const sans = await doc.embedFont(StandardFonts.Helvetica);
  const sansBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const sansItalic = await doc.embedFont(StandardFonts.HelveticaOblique);
  const serifBold = await doc.embedFont(StandardFonts.TimesRomanBold);
  const safe = (t: string, f: PDFFont = sans) => winAnsiSafe(t, f);

  let image: PDFImage | null = null;
  if (input.signature?.bytes?.length) {
    try {
      image = input.signature.format === 'jpg'
        ? await doc.embedJpg(input.signature.bytes)
        : await doc.embedPng(input.signature.bytes);
    } catch { image = null; }   // unreadable image: no signature is printed
  }

  const pages: PDFPage[] = [];
  const texts: DrawnText[] = [];
  let page!: PDFPage;
  let y = 0;

  const put = (t: string, x: number, baseline: number, size: number, font: PDFFont, color = C.ink) => {
    if (!t) return;
    page.drawText(t, { x, y: baseline, size, font, color });
    texts.push({ page: pages.length, text: t, x, y: baseline, width: font.widthOfTextAtSize(t, size), size });
  };

  const wordmark = (x: number, top: number, h: number, size: number) => {
    const d = drawWordmark(page, sansBold, x, top, h, size);
    texts.push({ page: pages.length, ...d });
  };

  const newPage = () => {
    page = doc.addPage([PAGE_W, PAGE_H]);
    pages.push(page);
    if (pages.length === 1) {
      page.drawRectangle({ x: 0, y: PAGE_H - HEAD_H, width: PAGE_W, height: HEAD_H, color: C.header });
      wordmark(MARGIN, PAGE_H - 13, 30, 19);
      page.drawRectangle({ x: 0, y: PAGE_H - HEAD_H - TITLE_H, width: PAGE_W, height: TITLE_H, color: C.band });
      page.drawRectangle({ x: 0, y: PAGE_H - HEAD_H - TITLE_H - 3, width: PAGE_W, height: 3, color: C.mint });
      put(safe(LICENCE_TEXT.title, serifBold), MARGIN, PAGE_H - HEAD_H - TITLE_H / 2 - 8, 23, serifBold, C.white);
      y = PAGE_H - HEAD_H - TITLE_H - 3 - 20;
    } else {
      page.drawRectangle({ x: 0, y: PAGE_H - SLIM_H, width: PAGE_W, height: SLIM_H, color: C.header });
      wordmark(MARGIN, PAGE_H - 6, 22, 13);
      const t = safe(LICENCE_TEXT.title, serifBold);
      put(t, PAGE_W - MARGIN - serifBold.widthOfTextAtSize(t, 12), PAGE_H - SLIM_H / 2 - 4, 12, serifBold, C.white);
      y = PAGE_H - SLIM_H - 24;
    }
  };
  const ensure = (h: number) => { if (y - h < BOTTOM) newPage(); };
  newPage();

  // ---- field panels: a mint row per field, label left, value (or a blank line to fill in) right
  const field = (labels: string[], value: string, opts: { blank?: boolean } = {}) => {
    const lines = value ? wrapText(safe(value), sans, 11, VALUE_W) : [''];
    const n = Math.max(lines.length, labels.length);
    const h = n * LEAD + 14;
    ensure(h);
    page.drawRectangle({ x: MARGIN, y: y - h, width: TEXT_W, height: h, color: C.surface });
    page.drawLine({ start: { x: MARGIN, y: y - h }, end: { x: MARGIN + TEXT_W, y: y - h }, thickness: 0.75, color: C.line });
    const first = y - 7 - 11;
    labels.forEach((l, i) => put(safe(l, sansBold), MARGIN + PAD, first - i * LEAD, 8.5, sansBold, C.label));
    if (value) lines.forEach((l, i) => put(l, VALUE_X, first - i * LEAD, 11, sans));
    else if (opts.blank !== false) {
      page.drawLine({ start: { x: VALUE_X, y: first - 2 }, end: { x: VALUE_X + VALUE_W, y: first - 2 }, thickness: 0.6, color: C.border });
    }
    y -= h;
  };

  field([LICENCE_TEXT.school], limitField(safe(input.schoolName)));
  const dates = limitField(input.performanceDates ?? '');
  const venue = limitField(input.performanceVenue ?? '');
  const details = limitField(input.performanceDetails ?? '');
  if (dates || venue) {
    // C-17: one row each, with a blank line to write on for the one that was not given.
    field([LICENCE_TEXT.dates], dates);
    field([LICENCE_TEXT.venue], venue);
  } else if (details) {
    // Orders made before C-17 hold dates and venue as one entry: it spans both template rows.
    field([LICENCE_TEXT.dates, LICENCE_TEXT.venue], details);
  } else {
    field([LICENCE_TEXT.dates], '');
    field([LICENCE_TEXT.venue], '');
  }
  field([LICENCE_TEXT.issued], formatLicenceDate(input.issuedAt));
  field([LICENCE_TEXT.expires], formatLicenceDate(input.expiresAt));

  // the template's note, always printed
  y -= 6;
  const noteLines = wrapText(safe(LICENCE_TEXT.missingNote, sansItalic), sansItalic, 9, TEXT_W);
  ensure(noteLines.length * 12 + 10);
  for (const l of noteLines) { y -= 12; put(l, MARGIN, y, 9, sansItalic, C.muted); }
  y -= 12;

  field([LICENCE_TEXT.musical], limitField(safe(input.musicalTitle)));
  field([LICENCE_TEXT.licenceNumber], input.licenceNumber);
  if (input.options.performanceCount) field([LICENCE_TEXT.performances], String(count));
  if (input.amendsLicenceNumber) field([LICENCE_TEXT.amends], input.amendsLicenceNumber);

  // ---- issued by, contact lines (and the signature image, if the editor chose one)
  y -= 18;
  const issuer = safe(input.business.legalName, serifBold);
  const email = (input.contact?.email ?? '').trim();
  const website = (input.contact?.website ?? LICENCE_WEBSITE).trim();
  const abn = input.business.abn?.trim();
  const sigH = image ? 60 : 0;
  ensure(4 * LEAD + 14 + sigH);
  y -= 13;
  put(safe(LICENCE_TEXT.issuedBy, sansBold), MARGIN, y, 8.5, sansBold, C.label);
  put(issuer, MARGIN + sansBold.widthOfTextAtSize(LICENCE_TEXT.issuedBy, 8.5) + 8, y - 1.5, 14, serifBold, C.accent);
  const contactLine = (label: string, value: string) => {
    y -= LEAD;
    put(safe(label), MARGIN, y, 10, sans, C.muted);
    put(safe(value), MARGIN + sans.widthOfTextAtSize(label, 10) + 5, y, 10, sans);
  };
  if (email) contactLine(LICENCE_TEXT.email, email);
  if (website) contactLine(LICENCE_TEXT.website, website);
  if (abn) { y -= LEAD; put(safe(`${LICENCE_TEXT.abn} ${abn}`), MARGIN, y, 10, sans, C.muted); }
  if (image) {
    const s = Math.min(180 / image.width, 48 / image.height, 1);
    y -= 8;
    page.drawImage(image, { x: MARGIN, y: y - 48, width: image.width * s, height: image.height * s });
    y -= 54;
    page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + 200, y }, thickness: 0.75, color: C.border });
    y -= 11;
    put(safe(LICENCE_TEXT.signature, sansBold), MARGIN, y, 8.5, sansBold, C.label);
  }

  // ---- conditions, numbered
  y -= 28;
  ensure(60);
  put(safe(LICENCE_TEXT.conditionsHeading, serifBold), MARGIN, y, 14, serifBold, C.accent);
  y -= 6;
  page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + 54, y }, thickness: 2, color: C.mint });
  const INDENT = 24;
  const CLEAD = 13;
  input.conditions.forEach((raw, i) => {
    const lines = wrapText(safe(conditionText(raw, count)), sans, 10, TEXT_W - INDENT);
    const keepTogether = lines.length <= 6;
    ensure(10 + (keepTogether ? lines.length : Math.min(lines.length, 2)) * CLEAD);
    y -= 7;
    lines.forEach((l, j) => {
      ensure(CLEAD);
      y -= CLEAD;
      if (j === 0) put(`${i + 1}.`, MARGIN, y, 10, sansBold, C.label);
      put(l, MARGIN + INDENT, y, 10, sans);
    });
  });

  // ---- footers
  const total = pages.length;
  for (const [i, p] of pages.entries()) {
    p.drawLine({ start: { x: MARGIN, y: FOOTER_Y + 14 }, end: { x: MARGIN + TEXT_W, y: FOOTER_Y + 14 }, thickness: 0.75, color: C.line });
    const t = safe(`${input.licenceNumber}   ${LICENCE_TEXT.page} ${i + 1} ${LICENCE_TEXT.of} ${total}`);
    p.drawText(t, { x: MARGIN, y: FOOTER_Y, size: 9, font: sans, color: C.muted });
    texts.push({ page: i + 1, text: t, x: MARGIN, y: FOOTER_Y, width: sans.widthOfTextAtSize(t, 9), size: 9 });
  }

  const bytes = await doc.save({ useObjectStreams: false });
  return { bytes, layout: { pages: total, texts } };
}
