import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LICENCE_PERFORMANCES, fillLicenceWording, normalisePerformances, performanceWording,
} from '../../src/lib/licence-wording';

describe('performanceWording', () => {
  it('2 gives exactly TWO and TWICE', () => {
    const w = performanceWording(2);
    expect(w).toEqual({ count: 2, number: 'TWO', performances: 'TWO performances', times: 'TWICE' });
  });

  it.each([
    [3, 'THREE', 'THREE TIMES'], [4, 'FOUR', 'FOUR TIMES'], [5, 'FIVE', 'FIVE TIMES'], [6, 'SIX', 'SIX TIMES'],
    [7, 'SEVEN', 'SEVEN TIMES'], [10, 'TEN', 'TEN TIMES'], [20, 'TWENTY', 'TWENTY TIMES'],
  ])('%i gives %s and %s', (n, num, times) => {
    const w = performanceWording(n);
    expect(w.number).toBe(num);
    expect(w.times).toBe(times);
    expect(w.performances).toBe(`${num} performances`);
  });

  it('one is singular', () => {
    expect(performanceWording(1)).toEqual({ count: 1, number: 'ONE', performances: 'ONE performance', times: 'ONCE' });
  });

  it('beyond the words, digits are used', () => {
    expect(performanceWording(25)).toMatchObject({ number: '25', times: '25 TIMES', performances: '25 performances' });
  });

  it('a missing or invalid count is the standard two', () => {
    for (const bad of [undefined, null, 0, -3, Number.NaN, Infinity, '3', {}]) {
      expect(normalisePerformances(bad)).toBe(DEFAULT_LICENCE_PERFORMANCES);
      expect(performanceWording(bad).times).toBe('TWICE');
    }
    expect(normalisePerformances(3.9)).toBe(3);
  });
});

describe('fillLicenceWording', () => {
  it('fills every token, repeated or not, and touches nothing else', () => {
    const t = 'give {PERFORMANCES} of it; perform it {TIMES}; more than {NUMBER}, {NUMBER}. Keep {OTHER} and TWO and (insert number).';
    expect(fillLicenceWording(t, 3)).toBe('give THREE performances of it; perform it THREE TIMES; more than THREE, THREE. Keep {OTHER} and TWO and (insert number).');
    expect(fillLicenceWording('plain text', 5)).toBe('plain text');
  });

  it('the old "(INSERT NUMBER)" placeholder can never get through', () => {
    expect(fillLicenceWording('x (INSERT NUMBER) y (INSERT NUMBER)', 4)).toBe('x FOUR y FOUR');
  });

  it('the standard licence reads exactly as the client template', () => {
    expect(fillLicenceWording('give {PERFORMANCES} of the above-named musical;', 2)).toBe('give TWO performances of the above-named musical;');
    expect(fillLicenceWording('perform the above-named musical {TIMES} to', 2)).toBe('perform the above-named musical TWICE to');
  });

  it('the licence product holds the tokens only where the template says TWO or TWICE', () => {
    const md = readFileSync(resolve(__dirname, '../../content/products/additional-performing-rights-licence.md'), 'utf8');
    expect(md.match(/\{PERFORMANCES\}/g)).toHaveLength(2);
    expect(md.match(/\{TIMES\}/g)).toHaveLength(1);
    expect(md).not.toContain('INSERT NUMBER');
  });
});
