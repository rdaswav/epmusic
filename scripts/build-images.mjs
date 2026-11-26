// Responsive images, run by `pnpm build` before Astro:
//  1. reads public/uploads/manifest.json (the migrated images; authoritative, never rewritten);
//  2. scans public/uploads/ for every other raster image (files Elisa uploads in the editor), reading
//     its real size with sharp; bad files warn and are skipped, SVGs pass through;
//  3. writes WebP derivatives of all of them to public/uploads/_img/ (git-ignored). Originals are untouched;
//  4. writes src/generated/image-sizes.json (git-ignored) with the merged sizes, read by src/lib/files.ts.
// Rebuilds are cached: an image is skipped when its sha256 is unchanged and every variant exists.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { hasVariants, variantPath, variantWidths, VARIANT_DIR } from '../src/lib/image-variants.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const QUALITY = 68;
/** Longest side decoded when making variants. The largest variant is 1600px, so nothing visible is lost. */
export const MAX_DECODE = 6000;
const SKIP_DIRS = new Set(['_img', 'files']);
const SCAN_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif']);
const RASTER_EXT = /^\.(jpe?g|png|webp|gif)$/i;
/** Image types that look like uploads but that we cannot make variants of: warn instead of ignoring. */
const OTHER_IMAGE_EXT = /^\.(avif|heic|heif|tiff?|bmp|ico|jfif|jxl)$/i;

const readJson = (file, fallback) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/** Every file under `dir` (sorted, posix paths relative to it), skipping `_img/`, `files/` and dotfiles. */
function walk(dir, prefix = '') {
  const found = [];
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (e.name.startsWith('.')) continue;
    if (e.isDirectory()) {
      if (!prefix && SKIP_DIRS.has(e.name)) continue;
      found.push(...walk(join(dir, e.name), `${prefix}${e.name}/`));
    } else if (e.isFile()) found.push(`${prefix}${e.name}`);
  }
  return found;
}

export async function buildImages(root = ROOT, { warn = (msg) => console.warn(`[images] warning: ${msg}`) } = {}) {
  const uploads = join(root, 'public/uploads');
  const out = join(root, 'public', VARIANT_DIR);
  mkdirSync(out, { recursive: true });
  /** @type {{ file: string; reason: string }[]} */
  const warnings = [];
  const skip = (file, reason) => {
    warnings.push({ file, reason });
    warn(`${file}: ${reason}; skipped`);
  };

  // 1. Migrated images: the manifest is authoritative for size.
  const manifest = readJson(join(uploads, 'manifest.json'), { files: [] });
  const items = [];
  const known = new Set();
  for (const f of manifest.files ?? []) {
    if (f.kind !== 'image') continue;
    known.add(f.path);
    if (!f.width || !f.height) known.delete(f.path); // no usable size: let the scan fill it
    else items.push({ path: f.path, width: f.width, height: f.height, from: 'manifest', exists: existsSync(join(root, 'public', f.path)) });
  }

  // 2. Everything else in public/uploads/.
  const scanCacheFile = join(root, 'src/generated/image-scan-cache.json'); // outside public/, so it is not published
  const scanCache = readJson(scanCacheFile, {});
  const nextScan = {};
  const passthrough = [];
  let scanned = 0;
  for (const rel of existsSync(uploads) ? walk(uploads) : []) {
    const path = `/uploads/${rel}`;
    if (known.has(path) || rel === 'manifest.json') continue;
    const ext = extname(rel);
    if (/^\.svg$/i.test(ext)) {
      passthrough.push(path); // served as it is: vector, no variants, no size needed
      continue;
    }
    if (OTHER_IMAGE_EXT.test(ext)) {
      skip(path, `unsupported image type ${ext.toLowerCase()} (use JPEG, PNG, WebP or GIF)`);
      continue;
    }
    if (!RASTER_EXT.test(ext)) continue; // PDFs, JSON and the like are not images
    const file = join(uploads, ...rel.split('/'));
    let buf;
    try {
      buf = readFileSync(file);
    } catch (err) {
      skip(path, `cannot read file (${err.message})`);
      continue;
    }
    const sha = sha256(buf);
    let info = scanCache[path]?.sha === sha ? scanCache[path] : null;
    if (!info) {
      try {
        const m = await sharp(buf).metadata();
        if (!SCAN_FORMATS.has(m.format)) throw new Error(`unsupported image format ${m.format}`);
        if (!m.width || !m.height) throw new Error('no pixel size');
        const swap = (m.orientation ?? 1) >= 5; // EXIF-rotated photos display with width and height swapped
        info = { sha, width: swap ? m.height : m.width, height: swap ? m.width : m.height, animated: (m.pages ?? 1) > 1 };
      } catch (err) {
        skip(path, `not a readable image (${String(err.message).split('\n')[0]})`);
        continue;
      }
    }
    nextScan[path] = info;
    scanned++;
    items.push({ path, width: info.width, height: info.height, from: 'scan', exists: true, sha, animated: info.animated });
  }

  // 3. Variants. A manifest image keeps its previous behaviour; a scanned one is rotated upright
  //    and any failure is a warning, never a build failure.
  const cacheFile = join(out, '.cache.json');
  const cache = readJson(cacheFile, {});
  const next = {};
  const wanted = new Set();
  /** @type {Record<string, { width: number; height: number; variants: boolean }>} */
  const sizes = {};
  let made = 0, skipped = 0, total = 0;
  for (const it of items.sort((a, b) => (a.path < b.path ? -1 : 1))) {
    const entry = { width: it.width, height: it.height, variants: false };
    sizes[it.path] = entry;
    if (!hasVariants(it.path) || !it.exists || it.animated) continue;
    const targets = variantWidths(it.width).map((w) => ({ w, rel: variantPath(it.path, w) }));
    const clash = targets.find((t) => wanted.has(t.rel));
    if (clash) {
      if (it.from === 'manifest') throw new Error(`[images] two uploads map to ${clash.rel}`);
      skip(it.path, `its variant name ${clash.rel} is already used by another upload; rename the file (size kept, original shown)`);
      continue;
    }
    for (const t of targets) wanted.add(t.rel);
    total++;
    const file = join(root, 'public', it.path);
    const sha = it.sha ?? sha256(readFileSync(file));
    const key = `${sha}:q${QUALITY}${it.from === 'scan' ? ':r' : ''}`; // a quality (or rotation) change must regenerate
    next[it.path] = key;
    if (cache[it.path] === key && targets.every((t) => existsSync(join(root, 'public', t.rel)))) {
      skipped++;
      entry.variants = true;
      continue;
    }
    try {
      // Decode once (capped at MAX_DECODE a side), then resize per width. Widths never exceed the original, so nothing is upscaled.
      let pipe = sharp(file, it.from === 'scan' ? {} : { limitInputPixels: false });
      if (it.from === 'scan') pipe = pipe.rotate();
      const raw = await pipe.resize({ width: MAX_DECODE, height: MAX_DECODE, fit: 'inside', withoutEnlargement: true }).raw().toBuffer({ resolveWithObject: true });
      for (const t of targets) {
        await sharp(raw.data, { raw: raw.info }).resize({ width: t.w, withoutEnlargement: true }).webp({ quality: QUALITY, effort: 5 }).toFile(join(root, 'public', t.rel));
      }
    } catch (err) {
      if (it.from === 'manifest') throw err;
      for (const t of targets) {
        wanted.delete(t.rel);
        rmSync(join(root, 'public', t.rel), { force: true });
      }
      delete next[it.path];
      delete nextScan[it.path];
      delete sizes[it.path]; // no size either: the page renders the plain original
      total--;
      scanned--;
      skip(it.path, `cannot be converted (${String(err.message).split('\n')[0]})`);
      continue;
    }
    made++;
    entry.variants = true;
  }
  for (const name of readdirSync(out)) {
    if (name.endsWith('.webp') && !wanted.has(`${VARIANT_DIR}/${name}`)) rmSync(join(out, name));
  }
  writeFileSync(cacheFile, JSON.stringify(next, null, 1));
  mkdirSync(dirname(scanCacheFile), { recursive: true });
  writeFileSync(scanCacheFile, JSON.stringify(nextScan, null, 1));

  // 4. Merged sizes for src/lib/files.ts (rewritten only when changed, so a rebuild stays quiet).
  const generated = join(root, 'src/generated/image-sizes.json');
  const json = `${JSON.stringify(Object.fromEntries(Object.entries(sizes).sort(([a], [b]) => (a < b ? -1 : 1))), null, 1)}\n`;
  mkdirSync(dirname(generated), { recursive: true });
  if (!existsSync(generated) || readFileSync(generated, 'utf8') !== json) writeFileSync(generated, json);

  return { made, skipped, total, scanned, passthrough, warnings, sizes };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const t = Date.now();
  const r = await buildImages();
  console.log(
    `[images] ${r.total} uploads: ${r.made} converted, ${r.skipped} cached; ${r.scanned} new from scan, ${r.passthrough.length} SVG, ${r.warnings.length} warnings (${((Date.now() - t) / 1000).toFixed(1)}s)`,
  );
}
