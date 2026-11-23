import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM script without type declarations
import { collectReferences, CONTENT_DIR, parseContentFile, ROOT, UPLOADS_DIR, walk } from '../../scripts/assets-inventory.mjs';

type Manifest = { files: { path: string; sha256: string; bytes: number; kind: string; referencedBy: string[]; width?: number; height?: number }[] };

const manifest: Manifest = JSON.parse(readFileSync(path.join(UPLOADS_DIR, 'manifest.json'), 'utf8'));
const byPath = new Map(manifest.files.map((f) => [f.path, f]));
const refs = collectReferences(CONTENT_DIR) as Map<string, { referencedBy: Set<string> }>;

describe('uploaded assets', () => {
  it('finds at least one /uploads/ reference in content', () => {
    expect(refs.size).toBeGreaterThan(0);
  });

  it('every /uploads/ reference exists on disk', () => {
    const missing = [...refs.keys()].filter((p) => !existsSync(path.join(ROOT, 'public', p)));
    expect(missing).toEqual([]);
  });

  it('every /uploads/ reference is in the manifest with a matching sha256 and size', () => {
    const problems: string[] = [];
    for (const p of refs.keys()) {
      const entry = byPath.get(p);
      if (!entry) {
        problems.push(`${p}: not in manifest`);
        continue;
      }
      const file = path.join(ROOT, 'public', p);
      if (!existsSync(file)) continue;
      const buf = readFileSync(file);
      if (createHash('sha256').update(buf).digest('hex') !== entry.sha256) problems.push(`${p}: sha256 mismatch`);
      if (statSync(file).size !== entry.bytes) problems.push(`${p}: byte count mismatch`);
    }
    expect(problems).toEqual([]);
  });

  it('manifest lists each referencing content file', () => {
    const problems: string[] = [];
    for (const [p, { referencedBy }] of refs) {
      const entry = byPath.get(p);
      if (!entry) continue;
      for (const rel of referencedBy) if (!entry.referencedBy.includes(rel)) problems.push(`${p}: missing ${rel}`);
    }
    expect(problems).toEqual([]);
  });

  it('no file on disk is missing from the manifest', () => {
    const onDisk = walk(UPLOADS_DIR)
      .filter((f) => !f.endsWith('manifest.json'))
      .map((f) => '/uploads/' + path.relative(UPLOADS_DIR, f).split(path.sep).join('/'));
    const unlisted = onDisk.filter((p) => !byPath.has(p));
    expect(unlisted).toEqual([]);
  });

  it('paid package files are not under public/', () => {
    const names = readdirSync(UPLOADS_DIR, { recursive: true }) as string[];
    const paid = names.filter((n) => /\.(mp3|wav|m4a|zip|mp4|mov)$/i.test(n) && !n.includes('manifest'));
    expect(paid).toEqual([]);
  });

  it('every image has a non-empty alt text next to it', () => {
    const problems: string[] = [];
    const visit = (node: unknown, rel: string, where: string) => {
      if (Array.isArray(node)) {
        node.forEach((n, i) => visit(n, rel, `${where}[${i}]`));
        return;
      }
      if (!node || typeof node !== 'object') return;
      const obj = node as Record<string, unknown>;
      for (const [key, value] of Object.entries(obj)) {
        if (typeof value === 'string' && value.startsWith('/uploads/') && !value.startsWith('/uploads/files/')) {
          const alt = obj[`${key}Alt`];
          if (typeof alt !== 'string' || alt.trim() === '') problems.push(`${rel} ${where}.${key}: no ${key}Alt`);
        }
        visit(value, rel, where ? `${where}.${key}` : key);
      }
    };
    for (const file of walk(CONTENT_DIR)) {
      const doc = parseContentFile(file);
      if (doc === null) continue;
      visit(doc, path.relative(ROOT, file).split(path.sep).join('/'), '');
    }
    expect(problems).toEqual([]);
  });
});
