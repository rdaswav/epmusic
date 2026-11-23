import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const MUSICALS = ['itsajungleoutthere', 'whenigrowup', 'the-prize', 'the-talent-show', 'christmasmusical'];
const PRODUCTS = [
  'it-s-a-jungle-out-there-complete-script-rehearsal-tracks-performance-tracks',
  'it-s-a-jungle-out-there-choreography-video',
  'when-i-grow-up-complete-musical-pack',
  'when-i-grow-up-choreography-video',
  'the-prize-complete-musical-package',
  'the-prize-choreography-video',
  'the-talent-show-musical-package',
  'the-talent-show-choreography-videos',
  'the-christmas-story',
  'additional-performing-rights-licence',
  'perusal-scripts-1',
];

type Doc = Record<string, any>;

/** Parse the YAML front matter of a Markdown content file. */
function readDoc(rel: string): { fm: Doc; body: string } {
  const text = readFileSync(path.join(ROOT, rel), 'utf8');
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) throw new Error(`${rel}: no front matter`);
  return { fm: parse(m[1]) as Doc, body: m[2] };
}

function listFiles(dir: string): string[] {
  const full = path.join(ROOT, dir);
  return existsSync(full) ? readdirSync(full).filter((f) => f.endsWith('.md')) : [];
}

const musicalPath = (slug: string) => `content/musicals/${slug}.md`;
const productPath = (slug: string) => `content/products/${slug}.md`;

const musicals = MUSICALS.map((slug) => ({ slug, ...readDoc(musicalPath(slug)) }));
const products = PRODUCTS.map((slug) => ({ slug, ...readDoc(productPath(slug)) }));
const productBySlug = new Map(products.map((p) => [p.slug, p]));

describe('content entries', () => {
  it('has 5 musicals and 11 products', () => {
    expect(listFiles('content/musicals')).toHaveLength(5);
    expect(listFiles('content/products')).toHaveLength(11);
    for (const slug of MUSICALS) expect(existsSync(path.join(ROOT, musicalPath(slug)))).toBe(true);
    for (const slug of PRODUCTS) expect(existsSync(path.join(ROOT, productPath(slug)))).toBe(true);
  });

  it('every musical package points at an existing package product', () => {
    for (const m of musicals) {
      const ref: string = m.fm.package;
      expect(ref, `${m.slug}.package`).toMatch(/^content\/products\/.+\.md$/);
      const product = productBySlug.get(path.basename(ref, '.md'));
      expect(product, `${m.slug}.package -> ${ref}`).toBeDefined();
      expect(product!.fm.kind, `${m.slug}.package kind`).toBe('package');
    }
  });

  it('every choreography product points at an existing choreography product', () => {
    for (const m of musicals) {
      if (!m.fm.choreography) continue;
      const ref: string = m.fm.choreography.product;
      const product = productBySlug.get(path.basename(ref, '.md'));
      expect(product, `${m.slug}.choreography.product -> ${ref}`).toBeDefined();
      expect(product!.fm.kind, `${m.slug}.choreography.product kind`).toBe('choreography');
    }
  });

  it('Christmas Story has no choreography object', () => {
    const christmas = musicals.find((m) => m.slug === 'christmasmusical')!;
    expect(christmas.fm.choreography).toBeUndefined();
  });

  it('prices match the buy page', () => {
    for (const p of products) {
      const expected =
        p.fm.kind === 'package' ? (p.slug === 'the-christmas-story' ? 200 : 250)
          : p.fm.kind === 'choreography' ? 100
            : p.fm.kind === 'licence' ? 35
              : 50;
      expect(p.fm.price, p.slug).toBe(expected);
    }
  });

  it('every musical has compare roles, minutes and season', () => {
    for (const m of musicals) {
      expect(typeof m.fm.compare?.roles, `${m.slug}.compare.roles`).toBe('number');
      expect(typeof m.fm.compare?.minutes, `${m.slug}.compare.minutes`).toBe('number');
      expect(typeof m.fm.compare?.season, `${m.slug}.compare.season`).toBe('string');
    }
  });

  it('every poster path starts with /uploads/', () => {
    for (const m of musicals) {
      expect(String(m.fm.poster), `${m.slug}.poster`).toMatch(/^\/uploads\//);
    }
  });

  it('licence product carries its conditions; perusal has no musical', () => {
    const licence = productBySlug.get('additional-performing-rights-licence')!;
    expect(licence.fm.conditions).toHaveLength(16);
    expect(productBySlug.get('perusal-scripts-1')!.fm.musical).toBeUndefined();
  });

  it('show-specific products reference an existing musical', () => {
    for (const p of products) {
      if (!p.fm.musical) continue;
      expect(existsSync(path.join(ROOT, p.fm.musical)), `${p.slug}.musical`).toBe(true);
    }
  });
});
