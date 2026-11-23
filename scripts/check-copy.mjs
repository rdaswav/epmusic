// Verbatim-copy check: every visitor-facing string in content/ must appear on the frozen
// golden/ copy of the live site (substring match after normalisation). See CLAUDE.md.
// Usage: node scripts/check-copy.mjs   (exit 1 if any string is not found)
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildCorpus,
  checkStrings,
  collectStrings,
  markdownStrings,
  splitFrontMatter,
} from './lib/copy.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GOLDEN = path.join(ROOT, 'golden');
const CONTENT = path.join(ROOT, 'content');
const TAG = '[check:copy]';

async function walk(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else out.push(full);
  }
  return out;
}

async function loadCorpus() {
  const pagesDir = path.join(GOLDEN, 'pages');
  if (!existsSync(pagesDir)) return null;
  const files = (await readdir(pagesDir)).filter((f) => f.endsWith('.json')).sort();
  const pages = [];
  for (const f of files) {
    pages.push(JSON.parse(await readFile(path.join(pagesDir, f), 'utf8')));
  }
  return buildCorpus(pages);
}

async function loadAllowlist() {
  const file = path.join(GOLDEN, 'allowlist.json');
  if (!existsSync(file)) return { entries: [] };
  return JSON.parse(await readFile(file, 'utf8'));
}

async function collectContent() {
  const items = [];
  const files = (await walk(CONTENT)).sort();
  for (const full of files) {
    const rel = path.relative(ROOT, full).split(path.sep).join('/');
    const text = await readFile(full, 'utf8');
    if (full.endsWith('.json')) {
      const data = JSON.parse(text);
      for (const s of collectStrings(data)) items.push({ file: rel, key: s.path, text: s.text });
    } else if (full.endsWith('.md')) {
      const { frontMatter, body } = splitFrontMatter(text);
      for (const [key, value] of Object.entries(frontMatter)) {
        if (typeof value !== 'string' || value.trim() === '') continue;
        // Reuse the JSON key rules for front-matter keys.
        const [s] = collectStrings({ [key]: value });
        if (s) items.push({ file: rel, key, text: s.text });
      }
      markdownStrings(body).forEach((t, i) => items.push({ file: rel, key: `body[${i}]`, text: t }));
    }
  }
  return items;
}

async function main() {
  const items = await collectContent();
  const corpus = await loadCorpus();

  if (items.length === 0) {
    console.log(`${TAG} 0 strings checked, 0 not found in golden (content/ has no strings)`);
    process.exit(0);
  }
  if (!corpus) {
    console.error(`${TAG} golden/pages/ not found; run scripts/crawl-golden.mjs first`);
    process.exit(1);
  }

  const allowlist = await loadAllowlist();
  const { checked, failures } = checkStrings(items, corpus.text, allowlist);
  console.log(`${TAG} ${checked} strings checked, ${failures.length} not found in golden`);
  for (const f of failures) {
    console.log(`${f.file}: ${f.key}: ${JSON.stringify(f.text)}`);
  }
  process.exit(failures.length > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(`${TAG} error: ${err.message}`);
  process.exit(1);
});
