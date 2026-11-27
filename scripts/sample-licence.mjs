// Writes the sample Performing Rights Licence PDFs for client review (H2-06):
//   samples/licence-package.pdf  (The Prize package, 2 performances: the standard licence)
//   samples/licence-package-4.pdf (The Prize package, 4 performances: two extra performances bought)
//   samples/licence-extra.pdf    (additional licence amending EP-2026-0001, 1 extra performance)
// Uses the real renderer, the real conditions and the current settings in
// content/, with made-up order data. Run: pnpm samples:licence
// (Node 22+ imports the TypeScript renderer directly.)
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCatalogue } from './build-catalogue.mjs';
import { renderLicencePdf } from '../src/lib/licence-pdf.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cat = buildCatalogue(root);
const lic = Object.values(cat.products).find((p) => p.kind === 'licence');
const prize = Object.values(cat.products).find((p) => p.kind === 'package' && p.musical === 'the-prize');
if (!lic?.conditions?.length || !prize) throw new Error('licence or The Prize package missing from content/products');

const addMonths = (d, m) => {
  const r = new Date(d);
  const day = r.getUTCDate();
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() + m);
  const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(day, last));
  return r;
};

const s = cat.licence;
const common = {
  schoolName: 'Sample Primary School',
  performanceDetails: '14 and 15 August 2026, Sample Primary School hall',
  business: { legalName: cat.business.legalName, abn: cat.business.abn },
  contact: { email: cat.contactEmail },
  options: { performanceCount: s.performanceCount, includedPerformances: s.includedPerformances },
  signature: null, // a real signature image is read from settings.licence.signature at runtime
};
const issued = new Date('2026-03-02T00:00:00.000Z');
const expires = addMonths(issued, s.validityMonths).toISOString();

const out = join(root, 'samples');
mkdirSync(out, { recursive: true });
const write = async (name, input) => {
  const bytes = await renderLicencePdf({ ...common, ...input });
  writeFileSync(join(out, name), bytes);
  console.log(`[samples] samples/${name} (${bytes.length} bytes)`);
};

// Packages hold only a summary today, so they print the licence product's conditions (see DECISIONS.md [C-05]).
const pkgConditions = prize.conditions?.length ? prize.conditions : lic.conditions;
await write('licence-package.pdf', {
  licenceNumber: 'EP-2026-0002', musicalTitle: prize.musicalTitle, performances: 2,
  issuedAt: issued.toISOString(), expiresAt: expires, conditions: pkgConditions,
});
await write('licence-package-4.pdf', {
  licenceNumber: 'EP-2026-0004', musicalTitle: prize.musicalTitle, performances: 4,
  issuedAt: issued.toISOString(), expiresAt: expires, conditions: pkgConditions,
});
await write('licence-extra.pdf', {
  licenceNumber: 'EP-2026-0003', musicalTitle: prize.musicalTitle, performances: 1,
  issuedAt: issued.toISOString(), expiresAt: expires, amendsLicenceNumber: 'EP-2026-0001', conditions: lic.conditions, performanceDetails: null, // no dates entered: the fields stay blank
});

// The blank licence the show pages link to ("Performing Rights Licence" in each package list). Same renderer and
// conditions, every buyer-specific field left blank, the standard two performances. Served from /uploads/files/.
// After regenerating, update the sha256 and byte count of this file in public/uploads/manifest.json.
const blank = await renderLicencePdf({
  ...common,
  schoolName: '', performanceDetails: null, licenceNumber: '', musicalTitle: '', performances: s.includedPerformances,
  issuedAt: '', expiresAt: '', conditions: lic.conditions,
});
writeFileSync(join(out, 'licence-blank.pdf'), blank);
const publicDir = join(root, 'public', 'uploads', 'files');
mkdirSync(publicDir, { recursive: true });
writeFileSync(join(publicDir, 'performing-rights-licence-sample.pdf'), blank);
console.log(`[samples] public/uploads/files/performing-rights-licence-sample.pdf (${blank.length} bytes)`);
