// SEO, sitemap, robots, redirects and the alt/heading audit, run against the built site (astro preview).
import { readFileSync } from 'node:fs';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const golden: { urls: Record<string, string> } = JSON.parse(readFileSync(new URL('../../golden/index.json', import.meta.url), 'utf8'));
// C-18: the two products hidden from the buy page keep their pages (old links) but are noindex and not in the sitemap.
const HIDDEN_PRODUCTS = ['/product-page/perusal-scripts-1/', '/product-page/additional-performing-rights-licence/'];
const NOINDEX = ['/thank-you/', '/404', '/privacy/', '/terms/', '/request-invoice/', ...HIDDEN_PRODUCTS];

/** Every <loc> of the sitemap index, then of each sitemap: absolute URLs. */
async function sitemapUrls(request: APIRequestContext): Promise<string[]> {
  const index = await (await request.get('/sitemap-index.xml')).text();
  const subs = [...index.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]!).pathname);
  const urls: string[] = [];
  for (const s of subs) {
    const xml = await (await request.get(s)).text();
    urls.push(...[...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!));
  }
  return urls;
}

const pathOf = (u: string) => new URL(u).pathname;

async function headOf(page: Page, path: string) {
  await page.goto(path);
  return page.evaluate(() => {
    const meta = (sel: string) => document.querySelector(sel)?.getAttribute('content') ?? null;
    const ld = [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => JSON.parse(s.textContent ?? 'null'));
    return {
      title: document.title,
      description: meta('meta[name="description"]'),
      canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? null,
      og: {
        title: meta('meta[property="og:title"]'), description: meta('meta[property="og:description"]'),
        url: meta('meta[property="og:url"]'), type: meta('meta[property="og:type"]'), image: meta('meta[property="og:image"]'),
      },
      twitterCard: meta('meta[name="twitter:card"]'),
      robots: meta('meta[name="robots"]'),
      ld,
      price: document.querySelector('[data-zone="price"]')?.textContent?.trim() ?? null,
    };
  });
}

test.describe('indexable pages', () => {
  test('every page has title, description, canonical and og tags', async ({ page, request }) => {
    const urls = await sitemapUrls(request);
    expect(urls.length).toBeGreaterThan(20);
    for (const u of urls) {
      const h = await headOf(page, pathOf(u));
      expect(h.title, u).not.toBe('');
      expect(h.description, u).toBeTruthy();
      expect(h.description!.length, u).toBeLessThanOrEqual(160);
      expect(h.canonical, u).toBe(u);
      expect(h.og.title, u).toBe(h.title);
      expect(h.og.description, u).toBe(h.description);
      expect(h.og.url, u).toBe(u);
      expect(h.og.type, u).toBeTruthy();
      expect(h.og.image, u).toMatch(/^https:\/\//);
      expect(h.twitterCard, u).toBeTruthy();
    }
  });

  test('titles and descriptions are unique across the site', async ({ page, request }) => {
    const titles = new Set<string>();
    const descs = new Set<string>();
    for (const u of await sitemapUrls(request)) {
      const h = await headOf(page, pathOf(u));
      expect(titles.has(h.title), `duplicate title ${h.title}`).toBe(false);
      expect(descs.has(h.description!), `duplicate description on ${u}`).toBe(false);
      titles.add(h.title);
      descs.add(h.description!);
    }
  });

  test('JSON-LD parses and carries the required fields', async ({ page, request }) => {
    for (const u of await sitemapUrls(request)) {
      const path = pathOf(u);
      const h = await headOf(page, path);
      const byType = (t: string) => h.ld.filter((o: any) => o?.['@type'] === t);
      const org = byType('Organization');
      expect(org.length, `${path} organization`).toBe(1);
      expect(org[0]).toMatchObject({ name: 'EPmusic', url: 'https://www.epmusic.com.au/', telephone: '+61 414 697 761' });
      expect(JSON.stringify(h.ld), path).not.toMatch(/aggregateRating|reviewRating/);
      for (const crumb of byType('BreadcrumbList')) {
        expect((crumb as any).itemListElement.map((i: any) => i.position)).toEqual(
          (crumb as any).itemListElement.map((_: unknown, i: number) => i + 1),
        );
      }
      for (const product of byType('Product')) {
        expect(product, path).toMatchObject({ name: expect.any(String), offers: { '@type': 'Offer', priceCurrency: 'AUD' } });
        expect(typeof (product as any).offers.price, path).toBe('number');
        expect((product as any).offers.availability, path).toMatch(/schema\.org\/(InStock|OutOfStock)$/);
      }
      for (const post of byType('BlogPosting')) {
        expect(post, path).toMatchObject({ headline: expect.any(String), datePublished: expect.any(String), image: expect.any(String), author: expect.any(Object) });
      }
    }
  });

  test('the price in the Product offer equals the visible price', async ({ page, request }) => {
    const products = (await sitemapUrls(request)).filter((u) => pathOf(u).startsWith('/product-page/') || /\/(itsajungleoutthere|whenigrowup|the-prize|the-talent-show|christmasmusical)\/$/.test(pathOf(u)));
    expect(products.length).toBe(14); // 9 indexable product pages plus the 5 show pages
    for (const u of products) {
      const h = await headOf(page, pathOf(u));
      const offer = h.ld.flatMap((o: any) => (o?.['@type'] === 'Product' ? [o] : []))[0];
      expect(offer, u).toBeTruthy();
      const visible = await page.locator(pathOf(u).startsWith('/product-page/') ? '.product__price' : '.buy__price').first().textContent();
      expect(Number(visible!.replace(/[^0-9.]/g, '')), u).toBe(offer.offers.price);
    }
  });

  test('noindex pages are absent from the sitemap and marked noindex', async ({ page, request }) => {
    const paths = (await sitemapUrls(request)).map(pathOf);
    for (const p of NOINDEX) expect(paths, p).not.toContain(p);
    for (const p of ['/thank-you/', '/privacy/', '/terms/', '/request-invoice/', ...HIDDEN_PRODUCTS]) {
      expect((await headOf(page, p)).robots, p).toBe('noindex, nofollow');
    }
  });

  test('every page has one h1, no skipped heading levels and every image has alt text', async ({ page, request }) => {
    for (const u of await sitemapUrls(request)) {
      await page.goto(pathOf(u));
      const audit = await page.evaluate(() => {
        const heads = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((h) => Number(h.tagName[1]));
        let skip = false;
        heads.reduce((prev, l) => { if (prev && l > prev + 1) skip = true; return l; }, 0);
        const imgs = [...document.querySelectorAll('img')].map((i) => i.getAttribute('alt'));
        return { h1: heads.filter((l) => l === 1).length, skip, missingAlt: imgs.filter((a) => a === null).length,
          longAlt: imgs.filter((a) => (a ?? '').length > 125).length };
      });
      expect(audit.h1, u).toBe(1);
      expect(audit.skip, u).toBe(false);
      expect(audit.missingAlt, u).toBe(0);
      expect(audit.longAlt, u).toBe(0);
    }
  });
});

test('robots.txt disallows the private routes and points to the sitemap', async ({ request }) => {
  const txt = await (await request.get('/robots.txt')).text();
  for (const d of ['/admin', '/api/', '/dl/', '/tina-island/']) expect(txt).toContain(`Disallow: ${d}`);
  expect(txt).toContain('Sitemap: https://www.epmusic.com.au/sitemap-index.xml');
});

test('every golden URL resolves with 200, or one 301 to a 200', async ({ request }) => {
  const failures: string[] = [];
  for (const url of Object.keys(golden.urls)) {
    const first = await request.get(pathOf(url), { maxRedirects: 0 });
    if (first.status() === 200) continue;
    const location = first.headers()['location'];
    if (first.status() !== 301 || !location) { failures.push(`${url} -> ${first.status()}`); continue; }
    const second = await request.get(location, { maxRedirects: 0 });
    if (second.status() !== 200) failures.push(`${url} -> 301 -> ${second.status()}`);
  }
  expect(failures).toEqual([]);
});
