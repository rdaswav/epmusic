import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import {
  blogPostingJsonLd, breadcrumbJsonLd, canonicalPath, clip, DESCRIPTION_MAX, firstSentence, jsonLdHtml,
  metaDescription, organizationJsonLd, pageMeta, pageTitle, productDescription, productJsonLd, productSchema,
  TITLE_MAX,
} from '../../src/lib/seo';

const SITE = 'https://www.epmusic.com.au/';

describe('titles', () => {
  it('appends the brand unless the name already has it', () => {
    expect(pageTitle('The Prize')).toBe('The Prize | EPmusic');
    expect(pageTitle('EPmusic - Primary School Musicals')).toBe('EPmusic - Primary School Musicals');
    expect(pageTitle('Horsham in Victoria', 'EPmusic Blog')).toBe('Horsham in Victoria | EPmusic Blog');
  });
  it('keeps titles within the length limit, clipping the name and keeping the brand', () => {
    const long = 'A Guide to Running Auditions and Casting your Primary School Musical';
    const t = pageTitle(long, 'EPmusic Blog');
    expect(t.length).toBeLessThanOrEqual(TITLE_MAX);
    expect(t.endsWith(' | EPmusic Blog')).toBe(true);
    expect(pageTitle('Short | EPmusic')).toBe('Short | EPmusic');
  });
});

describe('meta descriptions', () => {
  it('keeps a short description unchanged', () => {
    expect(metaDescription('A short line.')).toBe('A short line.');
  });
  it('uses whole sentences up to the limit', () => {
    const text = 'First sentence is here. Second sentence follows it. '.repeat(6);
    const d = metaDescription(text);
    expect(d.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
    expect(d.endsWith('.')).toBe(true);
  });
  it('clips one over-long sentence at a word boundary with an ellipsis', () => {
    const d = metaDescription('word '.repeat(80));
    expect(d.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
    expect(d.endsWith('…')).toBe(true);
  });
  it('takes the first sentence', () => {
    expect(firstSentence('Hello there. More text.')).toBe('Hello there.');
    expect(clip('abc def', 4)).toBe('abc…');
  });
  it('builds a page meta from content, with the content seo fields winning', () => {
    const m = pageMeta({ seo: { title: 'Set title | EPmusic', description: 'Set description.' }, name: 'Fallback' });
    expect(m).toEqual({ title: 'Set title | EPmusic', description: 'Set description.', image: undefined, imageAlt: undefined });
    expect(pageMeta({ name: 'Thank you', description: 'Your payment is complete.' }).title).toBe('Thank you | EPmusic');
  });
});

describe('product descriptions', () => {
  const body = { children: [{ type: 'p', children: [{ type: 'text', text: 'Perusal copies are available. Ask us.' }] }] };
  it('uses the first sentence of the product text and the price', () => {
    expect(productDescription({ name: 'Perusal', body, price: 50 })).toBe('Perusal copies are available. Price: $50 AUD.');
  });
  it('uses the owning musical tagline when the first line is a list intro', () => {
    const intro = 'This package contains:';
    const listBody = [{ type: 'p', children: [{ type: 'text', text: intro }] }];
    expect(productDescription({ name: 'X - Musical Package', body: listBody, price: 250, fallback: 'A funny musical. Yes.' }))
      .toBe('A funny musical. Price: $250 AUD.');
    expect(productDescription({ name: 'X - Musical Package', body: listBody, price: 250 })).toBe('X - Musical Package Price: $250 AUD.');
  });
});

describe('JSON-LD builders', () => {
  it('escapes < so no value can end the script tag', () => {
    expect(jsonLdHtml({ a: '</script>' })).not.toContain('</script');
  });
  it('canonical paths carry a trailing slash, files do not', () => {
    expect(canonicalPath('/blog')).toBe('/blog/');
    expect(canonicalPath('/blog/')).toBe('/blog/');
    expect(canonicalPath('/feed.xml')).toBe('/feed.xml');
  });
  it('Organization has the contact fields and only the socials that are set', () => {
    const o = organizationJsonLd({ name: 'EPmusic', url: SITE, telephone: '+61 414 697 761', email: 'a@b.c', sameAs: ['https://x', null, undefined] });
    expect(o).toMatchObject({ '@context': 'https://schema.org', '@type': 'Organization', name: 'EPmusic', url: SITE, telephone: '+61 414 697 761', sameAs: ['https://x'] });
    expect(organizationJsonLd({ name: 'EPmusic', url: SITE, sameAs: [] })).not.toHaveProperty('sameAs');
    expect(organizationJsonLd({ name: 'EPmusic', url: SITE, foundingYear: '2017' })).toMatchObject({ foundingDate: '2017' });
    expect(organizationJsonLd({ name: 'EPmusic', url: SITE, foundingYear: 'about 2017' })).not.toHaveProperty('foundingDate');
    expect(organizationJsonLd({ name: 'EPmusic', url: SITE })).not.toHaveProperty('foundingDate');
  });
  it('Product carries an AUD offer with a numeric price and no ratings', () => {
    const p = productJsonLd({ name: 'N', url: SITE, price: 250, available: true, offerUrl: SITE, image: 'https://i/x.jpg' });
    expect(p).toMatchObject({ '@type': 'Product', offers: { '@type': 'Offer', price: 250, priceCurrency: 'AUD', availability: 'https://schema.org/InStock' } });
    expect(JSON.stringify(p)).not.toMatch(/aggregateRating|reviewRating/);
    expect(productJsonLd({ name: 'N', url: SITE, price: 1, available: false, offerUrl: SITE }).offers)
      .toMatchObject({ availability: 'https://schema.org/OutOfStock' });
  });
  it('BreadcrumbList numbers its items from 1', () => {
    const b = breadcrumbJsonLd([{ name: 'a', url: SITE }, { name: 'b', url: `${SITE}b/` }]) as any;
    expect(b['@type']).toBe('BreadcrumbList');
    expect(b.itemListElement.map((i: any) => i.position)).toEqual([1, 2]);
  });
  it('BlogPosting has headline, dates and an author', () => {
    const b = blogPostingJsonLd({ headline: 'H', url: SITE, datePublished: '2024-07-16', author: 'EPmusic', publisher: 'EPmusic' }) as any;
    expect(b).toMatchObject({ '@type': 'BlogPosting', headline: 'H', datePublished: '2024-07-16', dateModified: '2024-07-16', author: { name: 'EPmusic' } });
  });
  it('productSchema returns null without a numeric price', () => {
    expect(productSchema(SITE, { filename: 'x', name: 'x', price: '250', image: null }, '/x/', 'd')).toBeNull();
  });
});

describe('real product content', () => {
  const dir = resolve(__dirname, '../../content/products');
  const products = readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => {
    const raw = readFileSync(resolve(dir, f), 'utf8');
    const [, front, ...rest] = raw.split('---');
    return { filename: f.replace(/\.md$/, ''), fm: parseYaml(front), body: rest.join('---').trim() };
  });
  it('every product yields a valid Product with the content price and a bounded description', () => {
    expect(products.length).toBeGreaterThan(0);
    for (const p of products) {
      const ld = productSchema(SITE, { filename: p.filename, name: p.fm.name, price: p.fm.price, image: p.fm.image, available: p.fm.available }, `/product-page/${p.filename}/`, productDescription({ name: p.fm.name, body: p.body, price: p.fm.price }));
      expect(ld, p.filename).not.toBeNull();
      expect((ld as any).offers.price).toBe(p.fm.price);
      expect((ld as any).description.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
    }
  });
});
