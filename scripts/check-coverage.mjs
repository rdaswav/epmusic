// Golden coverage check: every visitor-facing string on the frozen golden/ pages must appear in
// content/ (or be on the ignore list with a reason). Complements check-copy, which checks the
// other direction (content -> golden). See CLAUDE.md and golden/coverage-ignore.json.
// Usage: node scripts/check-coverage.mjs [--report-ignores] [--report-alts]   (exit 1 if any string is missing)
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildContentIndex, checkCoverage, parseIgnore } from './lib/coverage.mjs';
import { collectContent } from './lib/content-files.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GOLDEN_PAGES = path.join(ROOT, 'golden', 'pages');
const IGNORE_FILE = path.join(ROOT, 'golden', 'coverage-ignore.json');
const CONTENT = path.join(ROOT, 'content');
const TAG = '[check:coverage]';

async function loadPages() {
  if (!existsSync(GOLDEN_PAGES)) return null;
  const files = (await readdir(GOLDEN_PAGES)).filter((f) => f.endsWith('.json')).sort();
  const pages = [];
  for (const f of files) {
    const page = JSON.parse(await readFile(path.join(GOLDEN_PAGES, f), 'utf8'));
    pages.push({ name: f.replace(/\.json$/, ''), page });
  }
  return pages;
}

async function loadIgnores() {
  if (!existsSync(IGNORE_FILE)) return [];
  const data = JSON.parse(await readFile(IGNORE_FILE, 'utf8'));
  return (data.patterns || []).map(parseIgnore);
}

async function main() {
  const reportIgnores = process.argv.includes('--report-ignores');
  const pages = await loadPages();
  if (!pages) {
    console.error(`${TAG} golden/pages/ not found; run scripts/crawl-golden.mjs first`);
    process.exit(1);
  }
  const { items, rawFiles } = await collectContent(CONTENT, ROOT);
  const index = buildContentIndex(items, rawFiles);
  const ignores = await loadIgnores();
  const result = checkCoverage(pages, index, ignores);

  console.log(
    `${TAG} ${result.total} golden strings, ${result.found} found, ${result.ignored} ignored, ${result.missing.length} missing, ${result.altDifferences.length} live alts not carried (info)`,
  );
  let current = null;
  for (const m of result.missing) {
    if (m.page !== current) {
      current = m.page;
      console.log(`${m.page}:`);
    }
    console.log(`  - ${JSON.stringify(m.text)}`);
  }
  if (process.argv.includes('--report-alts')) {
    console.log(`${TAG} live alts not carried (content alt may be drafted instead):`);
    for (const a of result.altDifferences) console.log(`  ${a.page}: ${JSON.stringify(a.text)}`);
  }
  if (reportIgnores) {
    console.log(`${TAG} ignore patterns:`);
    for (const h of result.ignoreHits) {
      console.log(`  ${h.count} x ${h.match}  (${h.reason})`);
    }
  }
  process.exit(result.missing.length > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(`${TAG} error: ${err.message}`);
  process.exit(1);
});
