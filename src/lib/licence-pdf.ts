// Performing Rights Licence PDF (C-05). Plain, neutral layout built with
// pdf-lib and the standard Helvetica fonts only (no font files, Workers-safe).
//
// The licence wording is the client's: the conditions are printed exactly as
// the product holds them. Only the labels in LICENCE_TEXT are ours.
// Output depends only on the input (dates come from the issue date), so the
// same input always gives the same bytes.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';

/** Labels printed on the licence. New UI strings, not site copy. */
export const LICENCE_TEXT = {
  title: 'Performing Rights Licence',
  abn: 'ABN',
  licenceNumber: 'Licence number',
  musical: 'Musical',
  licensee: 'Licensee',
  performances: 'Performances licensed',
  datesAndVenue: 'Dates and venue',
  issued: 'Date of issue',
  expires: 'Expiry date',
  amends: 'Amends licence',
  conditions: 'Conditions',
  signature: 'Signature',
  page: 'Page',
  of: 'of',
} as const;

/** The placeholder the client's conditions contain. Printed as is unless fillInsertNumber is on. */
export const INSERT_NUMBER = '(INSERT NUMBER)';

export interface LicencePdfInput {
  licenceNumber: string;
  /** Blank when unknown (e.g. an extra licence for a Wix-era number): the row is left out. */
  musicalTitle: string;
  schoolName: string;
  performances: number;
  /** Free text from the buyer (dates and venue). Shown only when options.datesAndVenue. */
  performanceDetails?: string | null;
  /** ISO-8601; also becomes the PDF creation and modification date. */
  issuedAt: string;
  /** ISO-8601. */
  expiresAt: string;
  /** Set for an amended (additional) licence. */
  amendsLicenceNumber?: string | null;
  /** Verbatim from the product. */
  conditions: readonly string[];
  business: { legalName: string; abn?: string };
  options: {
    performanceCount: boolean;
    datesAndVenue: boolean;
    /** Replace "(INSERT NUMBER)" with includedPerformances. Default false. */
    fillInsertNumber?: boolean;
    includedPerformances?: number;
  };
  /** Embedded above the signature line when present. */
  signature?: { bytes: Uint8Array; format: 'png' | 'jpg' } | null;
}

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 56;
const FOOTER_Y = 30;
const BOTTOM = 62;
const TEXT_W = PAGE_W - MARGIN * 2;
const LABEL_W = 150;
const INK = rgb(0.1, 0.1, 0.1);
const GREY = rgb(0.45, 0.45, 0.45);

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'];

/** "23 November 2026", in UTC so the text does not depend on the server's zone. */
export function formatLicenceDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** Condition text as printed: verbatim, unless the editor switched on the number fill. */
export function conditionText(c: string, o: LicencePdfInput['options']): string {
  if (!o.fillInsertNumber || typeof o.includedPerformances !== 'number') return c;
  return c.split(INSERT_NUMBER).join(String(o.includedPerformances));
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

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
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

export async function renderLicencePdf(input: LicencePdfInput): Promise<Uint8Array> {
  const issued = new Date(input.issuedAt);
  const stamp = Number.isNaN(issued.getTime()) ? new Date(0) : issued;

  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setTitle(`${LICENCE_TEXT.title} ${input.licenceNumber}`);
  doc.setProducer('EPmusic');
  doc.setCreator('EPmusic');
  doc.setCreationDate(stamp);
  doc.setModificationDate(stamp);

  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const safe = (t: string, f: PDFFont = regular) => winAnsiSafe(t, f);

  let image: PDFImage | null = null;
  if (input.signature?.bytes?.length) {
    try {
      image = input.signature.format === 'jpg'
        ? await doc.embedJpg(input.signature.bytes)
        : await doc.embedPng(input.signature.bytes);
    } catch { image = null; }   // unreadable image: fall back to the signature line
  }

  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = 0;
  const newPage = () => {
    page = doc.addPage([PAGE_W, PAGE_H]);
    pages.push(page);
    y = PAGE_H - MARGIN;
  };
  const ensure = (h: number) => { if (y - h < BOTTOM) newPage(); };
  const text = (t: string, x: number, size: number, f: PDFFont = regular, color = INK) =>
    page.drawText(t, { x, y, size, font: f, color });
  newPage();

  // ---- header
  const title = safe(LICENCE_TEXT.title, bold);
  y -= 22;
  text(title, MARGIN, 24, bold);
  y -= 22;
  text(safe(input.business.legalName, bold), MARGIN, 13, bold);
  const abn = input.business.abn?.trim();
  if (abn) { y -= 16; text(safe(`${LICENCE_TEXT.abn} ${abn}`), MARGIN, 11); }
  y -= 14;
  page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 0.75, color: INK });
  y -= 10;

  // ---- fields
  const row = (label: string, value: string) => {
    const lines = wrap(safe(value), regular, 11, TEXT_W - LABEL_W);
    ensure(lines.length * 15 + 4);
    y -= 15;
    text(safe(label, bold), MARGIN, 10, bold, GREY);
    for (const [i, l] of lines.entries()) {
      if (i) y -= 15;
      text(l, MARGIN + LABEL_W, 11);
    }
  };
  row(LICENCE_TEXT.licenceNumber, input.licenceNumber);
  if (input.musicalTitle) row(LICENCE_TEXT.musical, input.musicalTitle);
  row(LICENCE_TEXT.licensee, input.schoolName);
  if (input.options.performanceCount) row(LICENCE_TEXT.performances, String(input.performances));
  const details = input.performanceDetails?.trim();
  if (input.options.datesAndVenue && details) row(LICENCE_TEXT.datesAndVenue, details);
  row(LICENCE_TEXT.issued, formatLicenceDate(input.issuedAt));
  row(LICENCE_TEXT.expires, formatLicenceDate(input.expiresAt));
  if (input.amendsLicenceNumber) row(LICENCE_TEXT.amends, input.amendsLicenceNumber);

  // ---- conditions
  y -= 16;
  ensure(60);
  y -= 14;
  text(safe(LICENCE_TEXT.conditions, bold), MARGIN, 13, bold);
  y -= 4;
  const INDENT = 16;
  for (const c of input.conditions) {
    const lines = wrap(safe(conditionText(c, input.options)), regular, 10.5, TEXT_W - INDENT);
    ensure(14 + Math.min(lines.length, 2) * 14);
    y -= 8;
    let first = true;
    for (const l of lines) {
      ensure(14);
      y -= 14;
      if (first) {
        page.drawCircle({ x: MARGIN + 4, y: y + 3.5, size: 1.6, color: INK });
        first = false;
      }
      text(l, MARGIN + INDENT, 10.5);
    }
  }

  // ---- signature
  const sigH = 70;
  y -= 24;
  ensure(sigH + 24);
  if (image) {
    const s = Math.min(180 / image.width, 56 / image.height, 1);
    page.drawImage(image, { x: MARGIN, y: y - 56, width: image.width * s, height: image.height * s });
  }
  y -= 62;
  page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + 200, y }, thickness: 0.75, color: INK });
  y -= 13;
  text(safe(LICENCE_TEXT.signature, bold), MARGIN, 9, bold, GREY);

  // ---- footers
  const total = pages.length;
  for (const [i, p] of pages.entries()) {
    p.drawText(safe(`${input.licenceNumber}   ${LICENCE_TEXT.page} ${i + 1} ${LICENCE_TEXT.of} ${total}`),
      { x: MARGIN, y: FOOTER_Y, size: 9, font: regular, color: GREY });
  }

  return doc.save({ useObjectStreams: false });
}
