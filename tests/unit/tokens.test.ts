import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const tokens = readFileSync('src/styles/tokens.css', 'utf8');
const theme = readFileSync('src/themes/wireframe.css', 'utf8');

const colourNames = [...tokens.matchAll(/(--color-[a-z-]+)\s*:/g)].map((m) => m[1]);
const themeValue = (name: string) =>
  theme.match(new RegExp(`${name}\\s*:\\s*([^;]+);`))?.[1].trim();

const rgb = (hex: string): [number, number, number] => {
  const h = hex.replace('#', '');
  const f = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16)) as [number, number, number];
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
const v = (n: string) => themeValue(`--color-${n}`)!;

describe('wireframe theme', () => {
  it('defines every colour token', () => {
    expect(colourNames.length).toBeGreaterThanOrEqual(12);
    for (const n of colourNames) expect(themeValue(n), n).toMatch(/^#[0-9a-f]{3,6}$/i);
  });

  it.each([
    ['text', 'bg', 4.5],
    ['text', 'surface', 4.5],
    ['text-muted', 'bg', 4.5],
    ['link', 'bg', 4.5],
    ['accent-contrast', 'accent', 4.5],
    ['focus', 'bg', 3],
    ['border', 'bg', 3],
  ])('contrast %s on %s >= %s', (fg, bg, min) => {
    expect(contrast(v(fg), v(bg))).toBeGreaterThanOrEqual(min);
  });

  it('uses neutral greys except success and error', () => {
    for (const n of colourNames) {
      if (n === '--color-success' || n === '--color-error') continue;
      const [r, g, b] = rgb(themeValue(n)!);
      expect(r === g && g === b, n).toBe(true);
    }
  });
});
