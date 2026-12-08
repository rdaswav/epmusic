import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { splitTrailingPeriod } from '../../src/lib/format';

const tokens = readFileSync('src/styles/tokens.css', 'utf8');
const familiar = readFileSync('src/themes/familiar.css', 'utf8');
const wireframe = readFileSync('src/themes/wireframe.css', 'utf8');
const themeCss = readFileSync('src/styles/theme.css', 'utf8');
const fontsCss = readFileSync('src/styles/fonts.css', 'utf8');

// Tokens that tokens.css leaves empty for the theme to fill (`--name:;`).
const themed = [...tokens.matchAll(/(--[a-z0-9-]+)\s*:\s*;/g)].map((m) => m[1]);
const value = (css: string, name: string) => css.match(new RegExp(`${name}\\s*:\\s*([^;]+);`))?.[1].trim();

const rgb = (hex: string): [number, number, number] => {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
};
const lum = (hex: string) => {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const c = (n: string) => value(familiar, `--color-${n}`)!;

describe('theme.css', () => {
  it('uses the Familiar theme and keeps wireframe as an importable fallback', () => {
    expect(themeCss).toContain("themes/familiar.css");
    expect(wireframe).toContain('--color-bg');
  });
});

describe('Familiar theme tokens', () => {
  it('has a value for every token the base tokens leave to the theme', () => {
    expect(themed.length).toBeGreaterThan(30);
    for (const n of themed) expect(value(familiar, n), `familiar ${n}`).toBeTruthy();
  });

  it('wireframe also has every themed token, so it still works as a fallback', () => {
    for (const n of themed) expect(value(wireframe, n), `wireframe ${n}`).toBeTruthy();
  });

  it('colour tokens are 6-digit hex', () => {
    for (const n of themed.filter((t) => t.startsWith('--color-'))) expect(value(familiar, n), n).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('uses the palette from the chosen mockup', () => {
    expect(c('header')).toBe('#2b7c74');
    expect(c('band')).toBe('#0f4a49');
    expect(c('surface')).toBe('#eef5f1');
    expect(c('mint')).toBe('#a3cdb3');
    expect(c('text')).toBe('#1b2422');
    // Issue #60 (client request, 2026-12-08): the footer is the deep green (same as band), not the mockup's near black.
    expect(c('footer')).toBe('#0f4a49');
  });

  it('declares the three families, self-hosted, latin only, swap', () => {
    for (const f of ['Fraunces', 'Jost', 'Oswald']) expect(fontsCss).toContain(`font-family: '${f}'`);
    expect(fontsCss).not.toMatch(/googleapis|gstatic/);
    expect(fontsCss).not.toMatch(/latin-ext|vietnamese|cyrillic|greek/);
    expect(fontsCss.match(/font-display: swap;/g)?.length).toBe(3);
    expect(fontsCss).toContain('size-adjust');
  });
});

describe('Familiar contrast (WCAG AA)', () => {
  it.each([
    // text pairs: 4.5
    ['text', 'bg', 4.5],
    ['text', 'surface', 4.5],
    ['text-muted', 'bg', 4.5],
    ['text-muted', 'surface', 4.5],
    ['link', 'bg', 4.5],
    ['link', 'surface', 4.5],
    ['label', 'bg', 4.5],
    ['label', 'surface', 4.5],
    ['accent-contrast', 'accent', 4.5],
    ['primary-contrast', 'primary', 4.5],
    ['accent', 'surface', 4.5],
    ['accent', 'bg', 4.5],
    ['mint-contrast', 'mint', 4.5],
    ['header-text', 'header', 4.5],
    ['band-text', 'band', 4.5],
    ['band-accent', 'band', 4.5],
    ['footer-text', 'footer', 4.5],
    ['footer-strong', 'footer', 4.5],
    ['wordmark-text', 'wordmark-bg', 4.5],
    ['wordmark-text', 'wordmark-bg-footer', 4.5],
    ['chip-text', 'chip-bg', 4.5],
    ['accent', 'chip-bg', 4.5],
    ['success', 'bg', 4.5],
    ['error', 'bg', 4.5],
    // UI components and focus rings: 3
    ['border', 'bg', 3],
    ['focus', 'bg', 3],
    ['focus', 'surface', 3],
    ['focus-on-dark', 'header', 3],
    ['focus-on-dark', 'band', 3],
    ['focus-on-dark', 'footer', 3],
    ['header-text', 'wordmark-bg', 3],
  ])('%s on %s >= %s', (fg, bg, min) => {
    expect(contrast(c(fg), c(bg))).toBeGreaterThanOrEqual(min as number);
  });

  it('the header button (accent text on a white button) passes on the teal header', () => {
    expect(contrast(c('bg'), c('header'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(c('accent'), c('bg'))).toBeGreaterThanOrEqual(4.5);
  });

  it('records why the adjusted pairs differ from the mockup', () => {
    // The mockup's label teal #2b7c74 is 4.48:1 on mint; the adjusted teal clears 4.5.
    expect(contrast('#2b7c74', '#eef5f1')).toBeLessThan(4.5);
    expect(contrast(c('label'), c('surface'))).toBeGreaterThanOrEqual(4.5);
    // The mockup's field border #c5d8ce is 1.5:1 on white; the adjusted edge clears 3.
    expect(contrast('#c5d8ce', '#ffffff')).toBeLessThan(3);
    expect(contrast(c('border'), c('bg'))).toBeGreaterThanOrEqual(3);
  });

  it('mint text is only used on the deep-teal band or the near-black footer, never on the header teal', () => {
    expect(contrast(c('mint'), c('band'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(c('mint'), c('footer'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(c('mint'), c('header'))).toBeLessThan(3);
  });
});

describe('splitTrailingPeriod', () => {
  it.each(['contact.', 'our team.', 'buy.', 'All Posts', 'Wait...', '', 'a.b'])('keeps %j byte-identical', (t) => {
    const { head, dot } = splitTrailingPeriod(t);
    expect(head + dot).toBe(t);
  });
  it('splits one trailing full stop only', () => {
    expect(splitTrailingPeriod('contact.')).toEqual({ head: 'contact', dot: '.' });
    expect(splitTrailingPeriod('All Posts')).toEqual({ head: 'All Posts', dot: '' });
    expect(splitTrailingPeriod('Wait...')).toEqual({ head: 'Wait...', dot: '' });
    expect(splitTrailingPeriod(null)).toEqual({ head: '', dot: '' });
  });
});
