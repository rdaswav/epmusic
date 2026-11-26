// Verbatim-copy check: every visitor-facing string in content/ must appear on the frozen
// golden/ copy of the live site (substring match after normalisation). See CLAUDE.md.
// Usage: node scripts/check-copy.mjs   (exit 1 if any string is not found)
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCorpus, checkStrings } from './lib/copy.mjs';
import { collectContent } from './lib/content-files.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GOLDEN = path.join(ROOT, 'golden');
const CONTENT = path.join(ROOT, 'content');
const TAG = '[check:copy]';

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

async function main() {
  const { items, drafts } = await collectContent(CONTENT, ROOT);
  const corpus = await loadCorpus();
  if (drafts.length > 0) {
    console.log(`${TAG} ${drafts.length} draft files not checked: ${drafts.join(', ')}`);
  }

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
