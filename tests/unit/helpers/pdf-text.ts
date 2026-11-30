// Tiny text extractor for PDFs made by pdf-lib with standard fonts: inflates
// every stream and reads the hex strings shown with Tj, per page, in order.
import { inflateSync } from 'node:zlib';

const WIN1252_HIGH: Record<number, string> = {
  0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…', 0x86: '†', 0x87: '‡', 0x88: 'ˆ', 0x89: '‰',
  0x8a: 'Š', 0x8b: '‹', 0x8c: 'Œ', 0x8e: 'Ž', 0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•',
  0x96: '–', 0x97: '—', 0x98: '˜', 0x99: '™', 0x9a: 'š', 0x9b: '›', 0x9c: 'œ', 0x9e: 'ž', 0x9f: 'Ÿ',
};

const decodeHex = (hex: string) => {
  let out = '';
  for (let i = 0; i + 1 < hex.length; i += 2) {
    const b = parseInt(hex.slice(i, i + 2), 16);
    out += WIN1252_HIGH[b] ?? String.fromCharCode(b);
  }
  return out;
};

/** One entry per page content stream: the drawn lines in order. */
export function pdfPageLines(bytes: Uint8Array): string[][] {
  const raw = Buffer.from(bytes).toString('latin1');
  const pages: string[][] = [];
  // pdf-lib writes "\nendstream" with no CR. The compressed data may itself end in 0x0d (about 1 in 256), so the
  // data is taken whole first and only then without a trailing CR; stripping the CR up front dropped a page at random.
  const re = /stream\r?\n([\s\S]*?)\nendstream/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    let content: string;
    const data = Buffer.from(m[1], 'latin1');
    try { content = inflateSync(data).toString('latin1'); } catch {
      if (data.at(-1) !== 0x0d) continue;
      try { content = inflateSync(data.subarray(0, -1)).toString('latin1'); } catch { continue; }
    }
    const lines = [...content.matchAll(/<([0-9A-Fa-f]*)>\s*Tj/g)].map((t) => decodeHex(t[1]));
    if (lines.length) pages.push(lines);
  }
  return pages;
}

export const pdfText = (bytes: Uint8Array) => pdfPageLines(bytes).flat().join(' ');
