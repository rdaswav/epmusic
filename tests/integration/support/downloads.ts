import { expect } from 'vitest';
import { FIXTURE_FILES } from './constants';
import { stack } from './helpers';

const fixture = (key: string) => Buffer.from(stack().fixtures[key], 'base64');

/** Fetches every link in a buyer email, checks status, bytes and headers, and Range support. Returns the link labels. */
export async function checkDownloads(sku: string, links: { label: string; url: string }[], licencePdf?: Buffer, extraFiles: string[] = []) {
  for (const link of links) {
    const pdfLicence = licencePdf && /^EP-\d{4}-\d{4}\.pdf$/.test(link.label);
    // C-16: a listing sku delivers the flat files in its folder; other skus the explicit fixture list.
    const listing = stack().listingSkus.includes(sku);
    const rel = extraFiles.find((f) => f === link.label) ?? (listing ? link.label : FIXTURE_FILES.find((f) => f.endsWith(link.label)));
    const expected = pdfLicence ? licencePdf! : fixture(`products/${sku}/${rel}`);
    expect(pdfLicence || rel, `link ${link.label} maps to a known file`).toBeTruthy();

    const res = await fetch(link.url);
    expect(res.status, link.label).toBe(200);
    const body = Buffer.from(await res.arrayBuffer());
    expect(body.equals(expected), `${link.label}: bytes`).toBe(true);
    expect(res.headers.get('content-length')).toBe(String(expected.length));
    expect(res.headers.get('content-disposition')).toContain('attachment');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    if (pdfLicence) expect(body.subarray(0, 5).toString()).toBe('%PDF-');

    const part = await fetch(link.url, { headers: { range: 'bytes=5-20' } });
    expect(part.status, `${link.label}: range`).toBe(206);
    expect(part.headers.get('content-range')).toBe(`bytes 5-20/${expected.length}`);
    expect(Buffer.from(await part.arrayBuffer()).equals(expected.subarray(5, 21))).toBe(true);
  }
  const first = links[0];
  const tail = await fetch(first.url, { headers: { range: 'bytes=-8' } });
  expect(tail.status).toBe(206);
  expect((await tail.arrayBuffer()).byteLength).toBe(8);
  const beyond = await fetch(first.url, { headers: { range: 'bytes=99999999-' } });
  expect(beyond.status).toBe(416);
  const head = await fetch(first.url, { method: 'HEAD' });
  expect(head.status).toBe(200);
}

