// Lists every /uploads/ value referenced by content/, with the content files that use it.
// Run directly: node scripts/assets-inventory.mjs  (prints JSON)
// Imported by scripts/assets-download.mjs and tests/unit/assets.test.ts.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(here, '..');
export const CONTENT_DIR = join(ROOT, 'content');
export const UPLOADS_DIR = join(ROOT, 'public', 'uploads');

export function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

// Parse one content file into a JS value (JSON, or YAML front matter for .md).
export function parseContentFile(file) {
  const raw = readFileSync(file, 'utf8');
  if (file.endsWith('.json')) return JSON.parse(raw);
  if (file.endsWith('.md')) {
    const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    return m ? parseYaml(m[1]) : {};
  }
  return null;
}

// Yields [keyPath, value] for every string value in a parsed document.
function* stringValues(node, path = '') {
  if (typeof node === 'string') yield [path, node];
  else if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) yield* stringValues(node[i], `${path}[${i}]`);
  } else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) yield* stringValues(v, path ? `${path}.${k}` : k);
  }
}

// Returns Map<uploadPath, { referencedBy: Set<contentRelPath>, fields: Set<keyPath> }>
export function collectReferences(contentDir = CONTENT_DIR) {
  const refs = new Map();
  for (const file of walk(contentDir)) {
    const doc = parseContentFile(file);
    if (doc === null) continue;
    const rel = relative(ROOT, file).split('\\').join('/');
    for (const [keyPath, value] of stringValues(doc)) {
      if (!value.startsWith('/uploads/')) continue;
      if (!refs.has(value)) refs.set(value, { referencedBy: new Set(), fields: new Set() });
      const entry = refs.get(value);
      entry.referencedBy.add(rel);
      entry.fields.add(keyPath);
    }
  }
  return refs;
}

// Wix source URL for a /uploads/ path, before any size-capping.
export function sourceUrlsFor(uploadPath) {
  const name = uploadPath.replace(/^\/uploads\//, '');
  if (name.startsWith('files/')) {
    return { kind: 'file', urls: [`https://www.epmusic.com.au/_files/ugd/${name.slice('files/'.length)}`] };
  }
  if (/\.(mp3|m4a|wav)$/i.test(name)) {
    return { kind: 'audio', urls: [`https://static.wixstatic.com/mp3/${name}`] };
  }
  return {
    kind: 'image',
    urls: [
      `https://static.wixstatic.com/media/${name}/v1/fit/w_2400,h_2400,q_90/${name}`,
      `https://static.wixstatic.com/media/${name}`,
    ],
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const refs = collectReferences();
  const out = [...refs.entries()].map(([path, { referencedBy, fields }]) => ({
    path,
    ...sourceUrlsFor(path),
    referencedBy: [...referencedBy].sort(),
    fields: [...fields].sort(),
  }));
  out.sort((a, b) => a.path.localeCompare(b.path));
  process.stdout.write(JSON.stringify(out, null, 2) + '\n');
}
