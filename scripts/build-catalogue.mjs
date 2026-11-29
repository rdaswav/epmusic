// Generates src/generated/catalogue.json from content/products, content/musicals
// and content/settings. The Worker takes every price from this file, never from
// request input. Exits 1 with a clear message on any problem.
import { readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { normaliseFileKey } from '../src/lib/file-key.mjs';
import { playlistUrlProblem } from '../src/lib/playlist-url.mjs';

const KINDS = ['package', 'choreography', 'licence', 'perusal'];

function frontMatter(file) {
  const m = readFileSync(file, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) throw new Error(`${file}: no front matter`);
  return parse(m[1]) ?? {};
}

/**
 * Validates `perusalScripts: [{ musical, file }]` (perusal products only). A mapped musical must exist, the
 * file must be a safe key under products/<sku>/, and neither a musical nor a file may appear twice.
 * Returns the entries with the musical slug and title resolved, or undefined when the field is absent.
 */
function perusalMapping(f, sku, fm, root, errors) {
  if (fm.perusalScripts === undefined || fm.perusalScripts === null) return undefined;
  if (fm.kind !== 'perusal') { errors.push(`${f}: perusalScripts is only allowed on a product of kind "perusal"`); return undefined; }
  if (!Array.isArray(fm.perusalScripts)) { errors.push(`${f}: perusalScripts must be a list`); return undefined; }
  const out = [];
  const seenMusical = new Set();
  const seenKey = new Set();
  fm.perusalScripts.forEach((e, i) => {
    const at = `${f}: perusalScripts[${i}]`;
    if (!e || typeof e !== 'object' || !e.musical) { errors.push(`${at}: needs a musical`); return; }
    const slug = String(e.musical).replace(/^.*\//, '').replace(/\.md$/, '');
    const mf = join(root, 'content/musicals', `${slug}.md`);
    let title = null;
    if (!existsSync(mf)) errors.push(`${at}: musical file content/musicals/${slug}.md does not exist`);
    else title = frontMatter(mf).title ?? null;
    const key = normaliseFileKey(sku, e.file);
    if (key === null) errors.push(`${at}: file ${JSON.stringify(e.file)} is not a valid file name under products/${sku}/`);
    if (seenMusical.has(slug)) errors.push(`${at}: musical "${slug}" is listed twice`);
    if (key !== null && seenKey.has(key)) errors.push(`${at}: file ${JSON.stringify(e.file)} is listed twice`);
    seenMusical.add(slug);
    if (key !== null) seenKey.add(key);
    if (key !== null && title !== null) out.push({ musical: slug, musicalTitle: String(title), file: String(e.file).trim() });
  });
  return out;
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
    // Perusal scripts (C-14): which musicals a perusal product can deliver, and the file for each.
    const perusalScripts = perusalMapping(f, sku, fm, root, errors);
    // Choreography playlist (C-19): paid content for the buyer email, never for a page.
    let playlistUrl;
    if (fm.playlistUrl !== undefined && fm.playlistUrl !== null && fm.playlistUrl !== '') {
      const why = fm.kind !== 'choreography' ? 'is only allowed on a product of kind "choreography"' : playlistUrlProblem(fm.playlistUrl);
      if (why) errors.push(`${f}: playlistUrl ${why}`);
      else playlistUrl = fm.playlistUrl;
    }
    products[sku] = {
      sku, name: fm.name ?? sku, kind: fm.kind, unitAmount: cents, musical, musicalTitle,
      available: fm.available !== false, files: Array.isArray(fm.files) ? fm.files : [],
      // Performing Rights Licence conditions, verbatim (C-05 prints them on the PDF).
      conditions: Array.isArray(fm.conditions) ? fm.conditions.map(String) : [],
      ...(perusalScripts ? { perusalScripts } : {}),
      ...(playlistUrl ? { playlistUrl } : {}),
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
    // Wording of the checkout questions on the buy page (C-17).
    checkoutForm: { ...settings.checkoutForm },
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
