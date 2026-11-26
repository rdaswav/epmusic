import { describe, expect, it } from 'vitest';
import {
  buildContentIndex,
  checkCoverage,
  isFound,
  musicalLabels,
  pageGoldenStrings,
  parseIgnore,
  stripListMarker,
  stripMusicalLabel,
} from '../../scripts/lib/coverage.mjs';

const page = (over: Record<string, unknown> = {}) => ({
  blocks: [],
  inputs: [],
  links: [],
  images: [],
  ...over,
});

describe('pageGoldenStrings', () => {
  it('collects blocks, input attributes, link text and image alts', () => {
    const p = page({
      blocks: [{ tag: 'h4', text: 'synopsis.' }],
      inputs: [{ placeholder: 'Email Address', ariaLabel: 'Email', label: '', text: '' }],
      links: [{ text: 'Buy musical' }],
      images: [{ src: 'x.jpg', alt: 'A photo' }],
    });
    expect(pageGoldenStrings(p)).toEqual(['synopsis.', 'Email Address', 'Email', 'Buy musical', 'A photo']);
  });

  it('normalises, drops empty strings and de-duplicates within a page', () => {
    const p = page({
      blocks: [{ text: '  Hello  there ' }, { text: 'Hello there' }, { text: '​' }],
    });
    expect(pageGoldenStrings(p)).toEqual(['Hello there']);
  });
});

describe('stripListMarker', () => {
  it('removes a numbered-list marker', () => {
    expect(stripListMarker('1. The Whole World at My Fingertips')).toBe('The Whole World at My Fingertips');
  });

  it('removes a bullet dash before an attribution', () => {
    expect(stripListMarker('- Parent, St Luke\'s Primary School')).toBe('Parent, St Luke\'s Primary School');
  });

  it('leaves a bare dash and ordinary text alone', () => {
    expect(stripListMarker('-')).toBe('-');
    expect(stripListMarker('Ages 8-12 (lead cast)')).toBe('Ages 8-12 (lead cast)');
  });
});

describe('musicalLabels and stripMusicalLabel', () => {
  it('reads musical values from JSON files only', () => {
    const files = [
      { file: 'content/reviews/a.json', text: '{ "quote": "\\"x\\"", "musical": "(The Prize)" }' },
      { file: 'content/musicals/b.md', text: 'musical: "(Not Read)"' },
    ];
    expect(musicalLabels(files)).toEqual(['(The Prize)']);
  });

  it('drops a trailing musical label only when it is exactly there', () => {
    expect(stripMusicalLabel('"Hi!" (The Prize)', ['(The Prize)'])).toBe('"Hi!"');
    expect(stripMusicalLabel('"Hi!" (The Prize) more', ['(The Prize)'])).toBe('"Hi!" (The Prize) more');
  });
});

describe('isFound', () => {
  const items = [{ file: 'c', key: 'k', text: 'Ages 8-12 (lead cast)' }];
  const rawFiles = [{ file: 'content/reviews/a.json', text: '{ "musical": "(When I Grow Up)" }' }];
  const index = buildContentIndex(items, rawFiles);

  it('finds a string that is a substring of a content string', () => {
    expect(isFound('Ages 8-12 (lead cast)', index)).toBe(true);
  });

  it('finds a string that is only in the normalised raw file text', () => {
    expect(isFound('"musical": "(When I Grow Up)"', index)).toBe(true);
  });

  it('finds a numbered track when the title is in content', () => {
    const idx = buildContentIndex([{ file: 'c', key: 'k', text: 'The Prize' }], []);
    expect(isFound('3. The Prize', idx)).toBe(true);
  });

  it('finds a quote followed by its musical label', () => {
    const idx = buildContentIndex([{ file: 'c', key: 'k', text: 'Amazing show!' }], rawFiles);
    expect(isFound('Amazing show! (When I Grow Up)', idx)).toBe(true);
  });

  it('does not find text that is absent', () => {
    expect(isFound('Something else entirely', index)).toBe(false);
  });

  it('does not match a different case', () => {
    expect(isFound('ages 8-12 (lead cast)', index)).toBe(false);
  });
});

describe('parseIgnore', () => {
  it('matches exact text after normalisation', () => {
    const ig = parseIgnore({ match: 'Log In', reason: 'chrome' });
    expect(ig.test('Log In')).toBe(true);
    expect(ig.test('Log In to your account')).toBe(false);
  });

  it('matches a /regex/ entry, with flags', () => {
    const ig = parseIgnore({ match: '/^\\d{1,2}:\\d{2}$/', reason: 'time' });
    expect(ig.test('00:50')).toBe(true);
    expect(ig.test('50:00 min')).toBe(false);
    const ci = parseIgnore({ match: '/\\.png$/i', reason: 'file' });
    expect(ci.test('Cover.PNG')).toBe(true);
  });

  it('rejects an entry with no reason', () => {
    expect(() => parseIgnore({ match: 'Log In', reason: '' })).toThrow(/reason/);
  });

  it('rejects an entry with no match', () => {
    expect(() => parseIgnore({ match: '', reason: 'x' })).toThrow(/match/);
  });
});

describe('checkCoverage', () => {
  const pages = [
    { name: 'home', page: page({ blocks: [{ text: 'Found here' }, { text: 'Log In' }, { text: 'Missing text' }] }) },
    { name: 'shop', page: page({ images: [{ alt: 'IMG_1.jpg' }, { alt: 'Gone' }] }) },
  ];
  const index = buildContentIndex([{ file: 'c', key: 'k', text: 'Found here' }], []);

  it('counts found, ignored and missing, and groups missing by page', () => {
    const ignores = [parseIgnore({ match: 'Log In', reason: 'chrome' }), parseIgnore({ match: '/\\.jpg$/', reason: 'file' })];
    const r = checkCoverage(pages, index, ignores);
    expect(r.total).toBe(5);
    expect(r.found).toBe(1);
    expect(r.ignored).toBe(2);
    expect(r.missing).toEqual([{ page: 'home', text: 'Missing text' }]);
    expect(r.altDifferences).toEqual([{ page: 'shop', text: 'Gone' }]);
  });

  it('counts ignore hits per pattern', () => {
    const ignores = [parseIgnore({ match: 'Log In', reason: 'chrome' }), parseIgnore({ match: '/\\.jpg$/', reason: 'file' })];
    const r = checkCoverage(pages, index, ignores);
    expect(r.ignoreHits.map((h) => h.count)).toEqual([1, 1]);
  });

  it('applies ignores only to strings that are not found', () => {
    const ignores = [parseIgnore({ match: 'Found here', reason: 'should not apply' })];
    const r = checkCoverage(pages, index, ignores);
    expect(r.found).toBe(1);
    expect(r.ignored).toBe(0);
    expect(r.ignoreHits[0].count).toBe(0);
  });

  it('reports nothing missing when every string is found or ignored', () => {
    const ignores = [
      parseIgnore({ match: 'Log In', reason: 'chrome' }),
      parseIgnore({ match: 'Missing text', reason: 'test' }),
      parseIgnore({ match: 'Gone', reason: 'test' }),
      parseIgnore({ match: '/\\.jpg$/', reason: 'file' }),
    ];
    const r = checkCoverage(pages, index, ignores);
    expect(r.missing).toEqual([]);
  });
});

import { checkCoverage as checkCoverage2, isFound as isFound2 } from '../../scripts/lib/coverage.mjs';
describe('orchestrator follow-up rules', () => {
  const index = { text: 'The Talent Show\nHello there', raw: '', musicals: [] };
  it('matches an all-capitals golden heading to title-case content', () => {
    expect(isFound2('THE TALENT SHOW', index)).toBe(true);
    expect(isFound2('THE PRIZE', index)).toBe(false);
  });
  it('reports image alts separately and does not fail on them', () => {
    const page = { blocks: [{ text: 'Hello there' }], images: [{ alt: 'A live alt' }] };
    const r = checkCoverage2([{ name: 'p', page }], index, []);
    expect(r.missing).toEqual([]);
    expect(r.altDifferences).toEqual([{ page: 'p', text: 'A live alt' }]);
  });
});
