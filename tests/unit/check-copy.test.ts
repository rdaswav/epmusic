import { describe, expect, it } from 'vitest';
import {
  buildCorpus,
  checkStrings,
  collectStrings,
  isDraftContent,
  isExcludedKey,
  markdownStrings,
  normalise,
} from '../../scripts/lib/copy.mjs';

describe('normalise', () => {
  it('replaces NBSP with a space', () => {
    expect(normalise('Email us')).toBe('Email us');
  });

  it('removes zero-width spaces and BOMs', () => {
    expect(normalise('Sub​scribe﻿ Now')).toBe('Subscribe Now');
  });

  it('collapses whitespace runs and trims', () => {
    expect(normalise('  one \n\t two   ')).toBe('one two');
  });

  it('applies NFC', () => {
    // 'é' as e + combining acute should normalise to the precomposed form
    expect(normalise('café')).toBe('café');
  });

  it('does not change quotes, apostrophes, dashes or case', () => {
    const s = "It's A Jungle – “Out” there";
    expect(normalise(s)).toBe(s);
  });
});

describe('substring match', () => {
  const corpus = buildCorpus([
    {
      title: 'EPmusic - Primary School Musicals',
      metaDescription: null,
      blocks: [{ tag: 'p', text: '80 minutes (approx.)' }],
      inputs: [{ placeholder: 'Email Address' }],
      links: [{ text: 'Subscribe Now', href: 'https://example.com' }],
      images: [{ src: 'https://x/y.jpg', alt: 'EPmusic Primary School Musicals Logo' }],
    },
  ]);

  it('passes a string drawn from part of a block', () => {
    const r = checkStrings([{ file: 'f', key: 'k', text: '80 minutes' }], corpus.text);
    expect(r.failures).toHaveLength(0);
  });

  it('passes when the content text has NBSP or extra spaces', () => {
    const r = checkStrings([{ file: 'f', key: 'k', text: '80 minutes  (approx.)' }], corpus.text);
    expect(r.failures).toHaveLength(0);
  });

  it('passes input placeholders, link text and image alt', () => {
    const r = checkStrings(
      [
        { file: 'f', key: 'a', text: 'Email Address' },
        { file: 'f', key: 'b', text: 'Subscribe Now' },
        { file: 'f', key: 'c', text: 'EPmusic Primary School Musicals Logo' },
      ],
      corpus.text,
    );
    expect(r.failures).toHaveLength(0);
  });

  it('fails a reworded string', () => {
    const r = checkStrings([{ file: 'content/x.json', key: 'body', text: '80 mins (approx.)' }], corpus.text);
    expect(r.failures).toEqual([{ file: 'content/x.json', key: 'body', text: '80 mins (approx.)' }]);
  });

  it('is case and quote sensitive', () => {
    const r = checkStrings([{ file: 'f', key: 'k', text: 'email address' }], corpus.text);
    expect(r.failures).toHaveLength(1);
  });

  it('passes allowlisted text only when it is listed', () => {
    const allow = { entries: [{ text: 'Brand new sentence.', reason: 'test' }] };
    expect(checkStrings([{ file: 'f', key: 'k', text: 'Brand new sentence.' }], corpus.text, allow).failures).toHaveLength(0);
    expect(checkStrings([{ file: 'f', key: 'k', text: 'Brand new sentence.' }], corpus.text).failures).toHaveLength(1);
  });
});

describe('excluded keys', () => {
  it('ignores keys on the exclusion list', () => {
    expect(isExcludedKey('href')).toBe(true);
    expect(isExcludedKey('youtubeId')).toBe(true);
    expect(isExcludedKey('heroImageAlt')).toBe(true);
    expect(isExcludedKey('imageAlt')).toBe(true);
    expect(isExcludedKey('title', 'seo')).toBe(true);
    expect(isExcludedKey('title', 'musical')).toBe(false);
  });

  it('ignores Tina bookkeeping keys that start with an underscore', () => {
    expect(isExcludedKey('_template')).toBe(true);
    expect(isExcludedKey('_sys')).toBe(true);
    expect(isExcludedKey('caption')).toBe(false);
  });

  it('does not collect strings under an excluded key', () => {
    const items = collectStrings({
      heading: 'Visible copy',
      href: '/some/where',
      youtubeId: 'abc123XYZ_-',
      seo: { title: 'SEO title pattern' },
      count: 6,
      flag: true,
    });
    expect(items.map((i) => i.text)).toEqual(['Visible copy']);
  });

  it('ignores an excluded key that holds an object', () => {
    const items = collectStrings({ musical: { name: 'Should not be checked' }, label: 'Checked' });
    expect(items.map((i) => i.text)).toEqual(['Checked']);
  });

  it('strips bold syntax from a page body but not from other fields', () => {
    const items = collectStrings({ body: '**Writers**\n\nA name', label: '**kept**' });
    expect(items.map((i) => i.text)).toEqual(['Writers', 'A name', '**kept**']);
  });
});

describe('markdown', () => {
  it('strips syntax and returns one string per paragraph, item and heading', () => {
    const body = [
      '# Heading **bold**',
      '',
      'Line one with [a link](https://x.y) and *emphasis*.',
      'Line two.',
      '',
      '- first item',
      '1. second item',
    ].join('\n');
    expect(markdownStrings(body)).toEqual([
      'Heading bold',
      'Line one with a link and emphasis. Line two.',
      'first item',
      'second item',
    ]);
  });
});

describe('draft content files', () => {
  it('treats a top-level draft: true as a draft', () => {
    expect(isDraftContent({ _template: 'simple', draft: true, body: 'New legal text.' })).toBe(true);
  });

  it('checks files whose draft is false, missing or not a boolean true', () => {
    expect(isDraftContent({ draft: false })).toBe(false);
    expect(isDraftContent({ heading: 'contact.' })).toBe(false);
    expect(isDraftContent({ draft: 'true' })).toBe(false);
    expect(isDraftContent(null)).toBe(false);
    expect(isDraftContent(['draft'])).toBe(false);
  });

  it('ignores a nested draft key: only the top level counts', () => {
    expect(isDraftContent({ seo: { draft: true }, heading: 'x' })).toBe(false);
  });
});

import { stripInlineMarkdown as stripEsc } from '../../scripts/lib/copy.mjs';
describe('markdown escapes', () => {
  it('shows an escaped character as itself', () => {
    expect(stripEsc('\\- Konstantin Stanislavski')).toBe('- Konstantin Stanislavski');
  });
});
