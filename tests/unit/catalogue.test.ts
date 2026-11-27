import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';

const root = resolve(__dirname, '../..');
const cat = buildCatalogue(root);
const products = Object.values(cat.products) as any[];

describe('catalogue from real content', () => {
  it('has 11 products', () => {
    expect(products).toHaveLength(11);
  });

  it('prices are integer cents', () => {
    for (const p of products) expect(Number.isInteger(p.unitAmount) && p.unitAmount > 0).toBe(true);
    for (const p of products.filter((p) => p.kind === 'package')) {
      expect(p.unitAmount).toBe(p.sku === 'the-christmas-story' ? 20000 : 25000);
    }
    for (const p of products.filter((p) => p.kind === 'choreography')) expect(p.unitAmount).toBe(10000);
    expect(products.find((p) => p.kind === 'licence').unitAmount).toBe(3500);
    expect(products.find((p) => p.kind === 'perusal').unitAmount).toBe(5000);
  });

  it('every package has an existing musical with a title', () => {
    for (const p of products.filter((p) => p.kind === 'package')) {
      expect(p.musical).toBeTruthy();
      expect(p.musicalTitle).toBeTruthy();
    }
  });

  it('carries the licence conditions verbatim on the additional licence', () => {
    const lic = products.find((p) => p.kind === 'licence');
    expect(lic.conditions).toHaveLength(17);
    // C-15: the performance-count conditions hold tokens the licence fills in; the old placeholder is gone.
    expect(lic.conditions[3]).toContain('{TIMES}');
    expect(lic.conditions[2]).toContain('{PERFORMANCES}');
    expect(lic.conditions.join(' ')).not.toContain('INSERT NUMBER');
    expect(lic.conditions[11]).toContain('“An EPmusic Musical”');
    // Only the additional licence carries a conditions field today; every other product has [].
    for (const p of products.filter((p) => p.kind !== 'licence')) expect(p.conditions).toEqual([]);
  });

  it('carries licence and business settings', () => {
    expect(cat.currency).toBe('aud');
    expect(cat.licence.validityMonths).toBe(18);
    expect(cat.business).toHaveProperty('gstRegistered');
  });

  it.skipIf(!existsSync(join(root, 'src/generated/catalogue.json')))('matches the generated file when present', () => {
    const gen = JSON.parse(readFileSync(join(root, 'src/generated/catalogue.json'), 'utf8'));
    expect(Object.keys(gen.products).sort()).toEqual(Object.keys(cat.products).sort());
  });
});

describe('catalogue validation', () => {
  function fixture() {
    const dir = mkdtempSync(join(tmpdir(), 'cat-'));
    cpSync(join(root, 'content'), join(dir, 'content'), { recursive: true });
    return dir;
  }

  it('fails on a product with no price', () => {
    const dir = fixture();
    try {
      writeFileSync(join(dir, 'content/products/free.md'), '---\nname: "Free"\nkind: "perusal"\n---\n');
      expect(() => buildCatalogue(dir)).toThrow(/free\.md: price/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('fails on a missing kind or missing musical', () => {
    const dir = fixture();
    try {
      writeFileSync(join(dir, 'content/products/x.md'),
        '---\nname: "X"\nprice: 5\nmusical: "content/musicals/nope.md"\n---\n');
      expect(() => buildCatalogue(dir)).toThrow(/kind must be[\s\S]*nope\.md does not exist/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
