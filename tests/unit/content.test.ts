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
    expect(licence.fm.conditions).toHaveLength(17);
    expect(productBySlug.get('perusal-scripts-1')!.fm.musical).toBeUndefined();
  });

  it('show-specific products reference an existing musical', () => {
    for (const p of products) {
      if (!p.fm.musical) continue;
      expect(existsSync(path.join(ROOT, p.fm.musical)), `${p.slug}.musical`).toBe(true);
    }
  });
});

// A-06: reviews, team, clients, posts and page singletons.
const readJson = (rel: string): Doc => JSON.parse(readFileSync(path.join(ROOT, rel), 'utf8'));
function listDir(dir: string): string[] {
  const full = path.join(ROOT, dir);
  return existsSync(full) ? readdirSync(full).filter((f) => !f.startsWith('.')) : [];
}
const jsonFiles = (dir: string) => listDir(dir).filter((f) => f.endsWith('.json'));
const mdFiles = (dir: string) => listDir(dir).filter((f) => f.endsWith('.md'));

describe('A-06 content entries', () => {
  it('reviews: 14 files, each with a quote, attribution lines, order and featured flag', () => {
    const files = jsonFiles('content/reviews');
    expect(files).toHaveLength(14);
    for (const f of files) {
      const r = readJson(`content/reviews/${f}`);
      expect(typeof r.quote, `${f}.quote`).toBe('string');
      expect(r.quote.trim(), `${f}.quote`).not.toBe('');
      expect(Array.isArray(r.attribution), `${f}.attribution`).toBe(true);
      expect(r.attribution.length, `${f}.attribution`).toBeGreaterThan(0);
      expect(typeof r.order, `${f}.order`).toBe('number');
      expect(typeof r.featured, `${f}.featured`).toBe('boolean');
    }
  });

  it('reviews: orders run 1..n', () => {
    const orders = jsonFiles('content/reviews')
      .map((f) => readJson(`content/reviews/${f}`).order as number)
      .sort((a, b) => a - b);
    expect(orders).toEqual(orders.map((_, i) => i + 1));
  });

  it('team: four members, each with a name, order and /uploads photo', () => {
    const files = mdFiles('content/team');
    expect(files).toHaveLength(4);
    for (const f of files) {
      const { fm } = readDoc(`content/team/${f}`);
      expect(typeof fm.name, `${f}.name`).toBe('string');
      expect(String(fm.photo), `${f}.photo`).toMatch(/^\/uploads\//);
      expect(typeof fm.order, `${f}.order`).toBe('number');
    }
  });

  it('clients: singleton with a heading, intro and 64 schools', () => {
    const c = readJson('content/clients/ourclients.json');
    expect(c.heading).toBe('our clients.');
    expect(typeof c.intro).toBe('string');
    expect(c.schools).toHaveLength(64);
  });

  it('posts: five files named after the old /post/ slugs, each with title and date', () => {
    const index = readJson('golden/index.json');
    const oldSlugs = Object.keys(index.urls as Record<string, string>)
      .filter((u) => u.includes('/post/'))
      .map((u) => u.split('/post/')[1]);
    const files = mdFiles('content/posts').map((f) => f.replace(/\.md$/, ''));
    expect(files.sort()).toEqual(oldSlugs.sort());
    for (const f of mdFiles('content/posts')) {
      const { fm } = readDoc(`content/posts/${f}`);
      expect(typeof fm.title, `${f}.title`).toBe('string');
      expect(typeof fm.date, `${f}.date`).toBe('string');
    }
  });

  it('pages: eleven live files, the two DRAFT pages (A-13), the unlisted report page (A-19) and the unlisted manage page (A-20), each naming a known template with an SEO title', () => {
    const templates = ['home', 'listing', 'simple', 'workshops', 'videos', 'contact', 'report', 'manage'];
    const files = jsonFiles('content/pages');
    expect(files).toHaveLength(15);
    for (const f of files) {
      const p = readJson(`content/pages/${f}`);
      expect(templates, `${f}._template`).toContain(p._template);
      expect(p.seo?.title, `${f}.seo.title`).toBeTruthy();
      if (p._template !== 'home') expect(p.heading, `${f}.heading`).toBeTruthy();
    }
  });
});
