// Generates src/generated/catalogue.json from content/products, content/musicals
// and content/settings. The Worker takes every price from this file, never from
// request input. Exits 1 with a clear message on any problem.
import { readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const KINDS = ['package', 'choreography', 'licence', 'perusal'];

function frontMatter(file) {
  const m = readFileSync(file, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) throw new Error(`${file}: no front matter`);
  return parse(m[1]) ?? {};
}

export function buildCatalogue(root) {
  const errors = [];
  const dir = join(root, 'content/products');
  const products = {};
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.md')).sort()) {
    const sku = f.slice(0, -3);
    if (sku in products) { errors.push(`duplicate sku "${sku}"`); continue; }
    const fm = frontMatter(join(dir, f));
    const cents = typeof fm.price === 'number' ? Math.round(fm.price * 100) : NaN;
    if (!(cents > 0)) errors.push(`${f}: price must be a positive number (got ${JSON.stringify(fm.price)})`);
    if (!KINDS.includes(fm.kind)) errors.push(`${f}: kind must be one of ${KINDS.join(', ')} (got ${JSON.stringify(fm.kind)})`);
    let musical = null;
    let musicalTitle = null;
    if (fm.musical) {
      musical = String(fm.musical).replace(/^.*\//, '').replace(/\.md$/, '');
      const mf = join(root, 'content/musicals', `${musical}.md`);
      if (!existsSync(mf)) errors.push(`${f}: musical file content/musicals/${musical}.md does not exist`);
      else musicalTitle = frontMatter(mf).title ?? null;
    }
    products[sku] = {
      sku, name: fm.name ?? sku, kind: fm.kind, unitAmount: cents, musical, musicalTitle,
      available: fm.available !== false, files: Array.isArray(fm.files) ? fm.files : [],
      // Performing Rights Licence conditions, verbatim (C-05 prints them on the PDF).
      conditions: Array.isArray(fm.conditions) ? fm.conditions.map(String) : [],
    };
  }
  const settings = JSON.parse(readFileSync(join(root, 'content/settings/settings.json'), 'utf8'));
  if (errors.length) throw new Error(errors.join('\n'));
  return {
    generatedAt: new Date().toISOString(), currency: 'aud', products,
    licence: { ...settings.licence }, business: { ...settings.business },
    // Reply-to / owner address and the optional order-email wording (C-06).
    contactEmail: settings.contact?.email ?? '', emails: { ...settings.emails },
    // Contact-form notification subject (C-09).
    contactForm: { ...settings.contactEmail },
    // Invoice-request wording and options (C-08).
    invoiceRequest: { ...settings.invoiceRequest },
  };
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]) === self) {
  const root = resolve(dirname(self), '..');
  try {
    const cat = buildCatalogue(root);
    const out = join(root, 'src/generated/catalogue.json');
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(cat, null, 2) + '\n');
    console.log(`[catalogue] ${Object.keys(cat.products).length} products -> src/generated/catalogue.json`);
  } catch (e) {
    console.error(`[catalogue] FAILED:\n${e.message}`);
    process.exit(1);
  }
}
