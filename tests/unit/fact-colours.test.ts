// A-27: the six fact chips (ages, duration, featured roles, ensemble size, songs, cost) have one fixed,
// distinct colour each, defined as tokens in the Familiar theme and used by the show pages and cards.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const familiar = readFileSync('src/themes/familiar.css', 'utf8');
const base = readFileSync('src/styles/base.css', 'utf8');

const FACTS = ['ages', 'duration', 'featuredRoles', 'ensembleSize', 'songs', 'cost'] as const;
// Display order of the chips (FactPanel.astro and MusicalCard.astro), so neighbours are the pairs to test.
const TOKEN: Record<(typeof FACTS)[number], string> = {
  ages: '--color-fact-ages',
  duration: '--color-fact-duration',
  featuredRoles: '--color-fact-featured-roles',
  ensembleSize: '--color-fact-ensemble-size',
  songs: '--color-fact-songs',
  cost: '--color-fact-cost',
};

const value = (name: string) => familiar.match(new RegExp(`${name}\\s*:\\s*([^;]+);`))?.[1].trim() ?? '';
const rgb = (hex: string): [number, number, number] => {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
};
const lin = (c: number) => {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex: string) => {
  const [r, g, b] = rgb(hex).map(lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
// CIE L*a*b* (D65) for lightness and colour difference.
const lab = (hex: string): [number, number, number] => {
  const [r, g, b] = rgb(hex).map(lin);
  const X = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
  const Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const Z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
};
const deltaE = (a: [number, number, number], b: [number, number, number]) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
// Deuteranopia (Machado, Oliveira and Fernandes 2009, severity 1.0) on linear RGB, back to sRGB bytes.
const deuteranopia = (hex: string): string => {
  const [r, g, b] = rgb(hex).map(lin);
  const M = [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ];
  const out = M.map((row) => row[0] * r + row[1] * g + row[2] * b);
  const enc = (c: number) => {
    const x = Math.min(1, Math.max(0, c));
    const s = x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
    return Math.round(s * 255).toString(16).padStart(2, '0');
  };
  return `#${out.map(enc).join('')}`;
};

const INK = value('--color-fact-text');

describe('fact chip colour tokens (Familiar theme)', () => {
  it('defines a 6-digit hex colour for every fact, and the text colour and neutral chip', () => {
    for (const f of FACTS) expect(value(TOKEN[f]), TOKEN[f]).toMatch(/^#[0-9a-f]{6}$/i);
    expect(INK).toMatch(/^#[0-9a-f]{6}$/i);
    expect(value('--color-fact-neutral')).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('the six colours are all different', () => {
    const values = FACTS.map((f) => value(TOKEN[f]).toLowerCase());
    expect(new Set(values).size).toBe(FACTS.length);
  });

  it.each(FACTS)('%s chip: dark text on its colour is at least 4.5:1', (f) => {
    expect(contrast(INK, value(TOKEN[f]))).toBeGreaterThanOrEqual(4.5);
  });

  it('neutral chip: dark text is at least 4.5:1', () => {
    expect(contrast(INK, value('--color-fact-neutral'))).toBeGreaterThanOrEqual(4.5);
  });

  it('neighbouring chips differ in lightness, so they are told apart in greyscale', () => {
    for (let i = 0; i + 1 < FACTS.length; i++) {
      const a = lab(value(TOKEN[FACTS[i]!]))[0];
      const b = lab(value(TOKEN[FACTS[i + 1]!]))[0];
      expect(Math.abs(a - b), `${FACTS[i]} / ${FACTS[i + 1]}`).toBeGreaterThanOrEqual(8);
    }
  });

  it('neighbouring chips stay apart for a viewer with deuteranopia', () => {
    for (let i = 0; i + 1 < FACTS.length; i++) {
      const a = lab(deuteranopia(value(TOKEN[FACTS[i]!])));
      const b = lab(deuteranopia(value(TOKEN[FACTS[i + 1]!])));
      expect(deltaE(a, b), `${FACTS[i]} / ${FACTS[i + 1]}`).toBeGreaterThanOrEqual(15);
    }
  });
});

describe('fact chips use the tokens, not one-off values', () => {
  it('base.css maps every fact to its token and has no fixed colours for the facts', () => {
    for (const f of FACTS) {
      expect(base).toContain(`[data-fact='${f}'] { --pill-bg: var(${TOKEN[f]}); --pill-fg: var(--color-fact-text); }`);
    }
    expect(base).not.toMatch(/data-fact='[a-zA-Z]+'\]\s*\{[^}]*#[0-9a-f]{3,6}/i);
  });
});
