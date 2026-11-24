import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildSrcset, fallbackVariant, hasVariants, variantPath, variantWidths } from '../../src/lib/image-variants.mjs';

describe('image variants', () => {
  it('never upscales: standard widths below the original, plus the original up to 1600', () => {
    expect(variantWidths(4000)).toEqual([400, 640, 800, 1200, 1600]);
    expect(variantWidths(1600)).toEqual([400, 640, 800, 1200, 1600]);
    expect(variantWidths(1000)).toEqual([400, 640, 800, 1000]);
    expect(variantWidths(300)).toEqual([300]);
    expect(variantWidths(0)).toEqual([]);
    expect(variantWidths(NaN)).toEqual([]);
  });

  it('maps an upload to its derivative path', () => {
    expect(variantPath('/uploads/04d64a_ab~mv2.png', 800)).toBe('/uploads/_img/04d64a_ab~mv2-800.webp');
  });

  it('builds a srcset in width order', () => {
    expect(buildSrcset('/uploads/a.jpg', 1000)).toBe('/uploads/_img/a-400.webp 400w, /uploads/_img/a-640.webp 640w, /uploads/_img/a-800.webp 800w, /uploads/_img/a-1000.webp 1000w');
    expect(buildSrcset('/uploads/a.jpg', 0)).toBe('');
  });

  it('picks the largest variant at or under 1200 as the fallback', () => {
    expect(fallbackVariant('/uploads/a.png', 5000)).toEqual({ path: '/uploads/_img/a-1200.webp', width: 1200 });
    expect(fallbackVariant('/uploads/a.png', 700)).toEqual({ path: '/uploads/_img/a-700.webp', width: 700 });
    expect(fallbackVariant('/uploads/a.png', 0)).toBeNull();
  });

  it('only handles raster uploads, not its own output or other paths', () => {
    expect(hasVariants('/uploads/a.PNG')).toBe(true);
    expect(hasVariants('/uploads/a.jpeg')).toBe(true);
    expect(hasVariants('/uploads/_img/a-400.webp')).toBe(false);
    expect(hasVariants('https://example.com/a.jpg')).toBe(false);
    expect(hasVariants('/uploads/files/a.pdf')).toBe(false);
    expect(hasVariants(null)).toBe(false);
  });

  it('every manifest image maps to distinct derivative names', () => {
    const manifest = JSON.parse(readFileSync(path.join(__dirname, '../../public/uploads/manifest.json'), 'utf8'));
    const names = new Set<string>();
    for (const f of manifest.files.filter((x: { kind: string; path: string }) => x.kind === 'image' && hasVariants(x.path))) {
      for (const w of variantWidths(f.width)) {
        const p = variantPath(f.path, w);
        expect(names.has(p), p).toBe(false);
        names.add(p);
      }
    }
    expect(names.size).toBeGreaterThan(0);
    // After `pnpm build` the files exist; before it they may not, so only check when the folder is there.
    if (existsSync(path.join(__dirname, '../../public/uploads/_img'))) {
      for (const p of names) expect(existsSync(path.join(__dirname, '../../public', p)), p).toBe(true);
    }
  });
});
