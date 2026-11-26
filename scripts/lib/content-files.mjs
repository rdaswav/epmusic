// Reads content/ the same way for every checker (check-copy and check-coverage), so both see
// exactly the same visitor-facing strings. I/O lives here; the string rules are in copy.mjs.
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { collectStrings, isDraftContent, markdownStrings, splitFrontMatter } from './copy.mjs';

export async function walk(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else out.push(full);
  }
  return out;
}

/**
 * Collect every visitor-facing string under `contentDir`.
 * Returns { items: [{ file, key, text }], rawFiles: [{ file, text }], drafts: [file] }, where rawFiles
 * holds each file's full text (used for the raw-file match in check-coverage). Files whose top-level
 * `draft` is true are left out of items and rawFiles and listed in drafts.
 */
export async function collectContent(contentDir, root) {
  const items = [];
  const rawFiles = [];
  const drafts = [];
  const files = (await walk(contentDir)).sort();
  for (const full of files) {
    const rel = path.relative(root, full).split(path.sep).join('/');
    const text = await readFile(full, 'utf8');
    if (full.endsWith('.json') && isDraftContent(JSON.parse(text))) {
      drafts.push(rel);
      continue;
    }
    rawFiles.push({ file: rel, text });
    if (full.endsWith('.json')) {
      const data = JSON.parse(text);
      for (const s of collectStrings(data)) items.push({ file: rel, key: s.path, text: s.text });
    } else if (full.endsWith('.md')) {
      const { frontMatter, body } = splitFrontMatter(text);
      for (const st of collectStrings(frontMatter)) items.push({ file: rel, key: st.path, text: st.text });
      markdownStrings(body).forEach((t, i) => items.push({ file: rel, key: `body[${i}]`, text: t }));
    }
  }
  return { items, rawFiles, drafts };
}
