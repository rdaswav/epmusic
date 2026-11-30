// The PDF text helper used by the licence tests must not drop a page when its compressed data ends in a CR byte
// (about 1 in 256 streams); that made purchase.test.ts fail at random in CI.
import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { pdfText } from './helpers/pdf-text';

describe('pdfText', () => {
  it('reads every page, including one whose compressed data ends in 0x0d', async () => {
    let found = 0;
    for (let i = 0; i < 4000 && found < 3; i++) {
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const school = `School ${i.toString(36)}${(i * 7919).toString(36)}`;
      doc.addPage().drawText(school, { x: 40, y: 700, size: 12, font });
      doc.addPage().drawText('Second page text', { x: 40, y: 700, size: 12, font });
      const bytes = await doc.save();
      const raw = Buffer.from(bytes).toString('latin1');
      const endsInCr = [...raw.matchAll(/stream\r?\n([\s\S]*?)\nendstream/g)].some((m) => m[1].endsWith('\r'));
      if (!endsInCr) continue;
      found++;
      const text = pdfText(bytes);
      expect(text).toContain(school);
      expect(text).toContain('Second page text');
    }
    expect(found, 'a stream ending in CR was found to test with').toBeGreaterThan(0);
  });
});
