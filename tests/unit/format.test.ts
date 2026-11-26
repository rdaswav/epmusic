import { describe, expect, it } from 'vitest';
import { formatPrice, musicalPrice } from '../../src/lib/format';

describe('formatPrice', () => {
  it('formats whole numbers without decimals', () => {
    expect(formatPrice(250)).toBe('$250');
    expect(formatPrice(35)).toBe('$35');
  });
  it('keeps two decimals for fractions', () => {
    expect(formatPrice(25.5)).toBe('$25.50');
  });
  it('passes strings through and handles empties', () => {
    expect(formatPrice('$250. Digital package')).toBe('$250. Digital package');
    expect(formatPrice(null)).toBe('');
    expect(formatPrice(undefined)).toBe('');
    expect(formatPrice(NaN)).toBe('');
  });
});

describe('musicalPrice', () => {
  it('prefers the package product price', () => {
    expect(musicalPrice({ package: { price: 250 }, facts: { cost: '$999' } } as never)).toBe('$250');
  });
  it('falls back to facts.cost as stored', () => {
    expect(musicalPrice({ package: null, facts: { cost: '$250. Digital' } } as never)).toBe('$250. Digital');
    expect(musicalPrice({} as never)).toBe('');
  });
});
