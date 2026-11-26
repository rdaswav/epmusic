// Pure functions for the golden coverage check (scripts/check-coverage.mjs). No I/O, so
// tests/unit/coverage.test.ts can import them directly.
import { normalise } from './copy.mjs';

/**
 * Every visitor-facing string on one golden page: blocks, input label/placeholder/aria/text,
 * link text and image alt. Returns normalised strings, in page order, without duplicates and
 * without empty strings.
 */
export function pageGoldenStrings(page, { withKind = false } = {}) {
  const raw = [];
  for (const b of page.blocks || []) raw.push([b.text, 'text']);
  for (const i of page.inputs || []) for (const v of [i.placeholder, i.label, i.ariaLabel, i.text]) raw.push([v, 'text']);
  for (const l of page.links || []) raw.push([l.text, 'text']);
  for (const img of page.images || []) raw.push([img.alt, 'alt']);
  const seen = new Set();
  const out = [];
  for (const [s, kind] of raw) {
    if (typeof s !== 'string') continue;
    const n = normalise(s);
    if (n === '' || seen.has(n)) continue;
    seen.add(n);
    out.push(withKind ? { text: n, kind } : n);
  }
  return out;
}

/**
 * Musical names that the reviews template prints after a quote. Each review keeps its quote and
 * its musical as separate fields (check-copy skips the `musical` key), and the live page joins
 * them as "quote (Musical name)". Returns the stored values, e.g. "(The Prize)".
 */
export function musicalLabels(rawFiles) {
  const out = new Set();
  for (const f of rawFiles) {
    if (!f.file.endsWith('.json')) continue;
    for (const m of f.text.matchAll(/"musical"\s*:\s*("(?:[^"\\]|\\.)*")/g)) {
      const v = normalise(JSON.parse(m[1]));
      if (v !== '') out.add(v);
    }
  }
  return [...out];
}

/**
 * Index of everything the content can say: the normalised content strings (as check-copy sees
 * them), the normalised raw content files and the musical labels. A golden string is found if it
 * is a substring of either, after the list-marker and musical-label rules.
 */
export function buildContentIndex(items, rawFiles) {
  const text = items.map((i) => normalise(i.text)).filter(Boolean).join('\n');
  const raw = rawFiles.map((f) => normalise(f.text)).join('\n');
  return { text, raw, musicals: musicalLabels(rawFiles) };
}

/**
 * Live track lists and reviews put a list marker in front of the text ("1. Title", "- Name,
 * role"). The marker is presentation, not copy, so the match uses the text after it; the text
 * itself must still be in content.
 */
export function stripListMarker(norm) {
  return norm.replace(/^(?:\d+\.|-) +/, '');
}

/** Drop a trailing " <musical label>" that the page prints after a quote. */
export function stripMusicalLabel(norm, labels) {
  for (const label of labels) {
    if (norm.endsWith(` ${label}`)) return norm.slice(0, -(label.length + 1));
  }
  return norm;
}

export function isFound(norm, index) {
  const key = stripMusicalLabel(stripListMarker(norm), index.musicals || []);
  if (index.text.includes(key) || index.raw.includes(key)) return true;
  // The live site sets some headings in capitals by typing them that way; the site now does it
  // with CSS (text-transform), so an all-capitals golden string matches its title-case content.
  if (/[A-Z]/.test(key) && key === key.toUpperCase()) {
    const upper = (s) => s.toUpperCase();
    return upper(index.text).includes(key) || upper(index.raw).includes(key);
  }
  return false;
}

/**
 * Parse one ignore entry: { match, reason }. `match` is either exact text (compared after
 * normalise) or a regex written as /pattern/ or /pattern/flags. Throws on a malformed entry so a
 * typo cannot silently ignore nothing.
 */
export function parseIgnore(entry) {
  if (!entry || typeof entry.match !== 'string' || entry.match === '') {
    throw new Error('ignore entry needs a non-empty "match"');
  }
  if (typeof entry.reason !== 'string' || entry.reason.trim() === '') {
    throw new Error(`ignore entry "${entry.match}" needs a "reason"`);
  }
  const re = entry.match.match(/^\/(.+)\/([a-z]*)$/);
  if (re) {
    const rx = new RegExp(re[1], re[2]);
    return { match: entry.match, reason: entry.reason, test: (norm) => rx.test(norm) };
  }
  const exact = normalise(entry.match);
  return { match: entry.match, reason: entry.reason, test: (norm) => norm === exact };
}

/**
 * Check every golden string on every page.
 * pages: [{ name, page }]. index: from buildContentIndex. ignores: parsed by parseIgnore.
 * Order of precedence: found > ignored > missing. Ignore patterns only apply to strings that
 * are not found.
 * Returns { total, found, ignored, missing: [{ page, text }], ignoreHits: [{ match, reason, count }] }.
 */
export function checkCoverage(pages, index, ignores = []) {
  const ignoreHits = ignores.map((ig) => ({ match: ig.match, reason: ig.reason, count: 0 }));
  let total = 0;
  let found = 0;
  let ignored = 0;
  const missing = [];
  // Image alt text is accessibility text the build may draft (A-03 spec: `*Alt` keys are not
  // checked against golden), so a live alt that content does not carry is reported, not failed.
  const altDifferences = [];
  for (const { name, page } of pages) {
    for (const { text: norm, kind } of pageGoldenStrings(page, { withKind: true })) {
      total += 1;
      if (isFound(norm, index)) {
        found += 1;
        continue;
      }
      const hit = ignores.findIndex((ig) => ig.test(norm));
      if (hit !== -1) {
        ignored += 1;
        ignoreHits[hit].count += 1;
        continue;
      }
      if (kind === 'alt') altDifferences.push({ page: name, text: norm });
      else missing.push({ page: name, text: norm });
    }
  }
  return { total, found, ignored, missing, altDifferences, ignoreHits };
}
