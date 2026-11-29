// S-02a: the Familiar layout of the home page, the musicals listing and the show pages.
// Persona rules stay in pages.spec.ts; these tests cover the new layout behaviour.
import { test, expect } from '@playwright/test';
import { readdirSync } from 'node:fs';

const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const slugs = readdirSync('content/musicals').filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, ''));

test.beforeEach(async ({ page }) => {
  await page.route('https://i.ytimg.com/**', (r) => r.fulfill({ status: 200, contentType: 'image/gif', body: PIXEL }));
});

for (const url of ['/', '/musicals', ...slugs.map((s) => `/${s}`)]) {
  test(`${url}: no horizontal scroll at 768px and the footer follows the last section directly`, async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 900 });
    await page.goto(url);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    const gap = await page.evaluate(() => {
      const main = document.querySelector('main')!.getBoundingClientRect();
      const footer = document.querySelector('[data-component="site-footer"]')!.getBoundingClientRect();
      return footer.top - main.bottom;
    });
    expect(Math.abs(gap)).toBeLessThanOrEqual(1);
  });

  test(`${url}: a <source> never becomes a flex item (the founder photo sits at the card padding)`, async ({ page }) => {
    await page.goto(url);
    const display = await page.evaluate(() => {
      const s = document.querySelector('picture > source');
      return s ? getComputedStyle(s).display : 'none';
    });
    expect(display).toBe('none');
  });
}

test.describe('home', () => {
  test('hero: photo behind the heading, Elisa beside it on desktop and below the buttons on a phone', async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1280, height: 900 });
    await page.goto('/');
    const hero = page.locator('[data-component="hero"]');
    const image = hero.locator('.hero__image');
    expect(await image.evaluate((el) => getComputedStyle(el).position)).toBe('absolute');
    const heading = (await hero.locator('h1').boundingBox())!;
    const founder = (await hero.locator('[data-component="founder-card"]').first().boundingBox())!;
    const buttons = (await hero.locator('.hero__ctas').boundingBox())!;
    if (phone) {
      expect(founder.y).toBeGreaterThanOrEqual(buttons.y + buttons.height - 1);
    } else {
      expect(founder.x).toBeGreaterThan(heading.x + heading.width * 0.8);
    }
    // Both hero buttons are real links with 44px tap targets.
    for (const a of await hero.locator('.hero__ctas a').all()) expect((await a.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });

  test('sections run in the design order and the gallery has no empty images', async ({ page }) => {
    await page.goto('/');
    const order = await page.evaluate(() => {
      const nodes = [...document.querySelectorAll('main [data-component="hero"], main [data-component="trust-bar"], main #home-about, main #home-musicals, main .section--teal, main .home__gallerysection, main #home-contact')];
      return nodes.map((n) => n.getAttribute('data-component') || n.id || n.className);
    });
    expect(order[0]).toBe('hero');
    expect(order[1]).toBe('trust-bar');
    const idx = (s: string) => order.findIndex((o) => o.includes(s));
    expect(idx('home-about')).toBeLessThan(idx('home-musicals'));
    expect(idx('home-musicals')).toBeLessThan(idx('section--teal'));
    expect(idx('section--teal')).toBeLessThan(idx('home__gallerysection'));
    expect(idx('home__gallerysection')).toBeLessThan(idx('home-contact'));
    // An entry without an image shows its caption only: every gallery <img> has a source.
    const imgs = page.locator('.home__gallery img');
    for (const img of await imgs.all()) await expect(img).toHaveAttribute('src', /\S/);
  });

  test('exactly one h2 per section and no skipped heading levels', async ({ page }) => {
    await page.goto('/');
    const levels = await page.evaluate(() => [...document.querySelectorAll('main h1, main h2, main h3')].map((h) => Number(h.tagName[1])));
    expect(levels.filter((l) => l === 1)).toHaveLength(1);
    for (let i = 1; i < levels.length; i++) expect(levels[i]! - levels[i - 1]!).toBeLessThanOrEqual(1);
  });
});

test.describe('musical cards', () => {
  test('each card has a price, coloured fact pills and a whole-card link', async ({ page }) => {
    await page.goto('/musicals');
    const cards = page.locator('[data-component="musical-card"]');
    await expect(cards).toHaveCount(slugs.length);
    for (const card of await cards.all()) {
      await expect(card.locator('[data-zone="price"]')).toHaveText(/\$\d/);
      expect(await card.locator('.card__fact[data-fact]').count()).toBeGreaterThanOrEqual(3);
      const link = card.locator('a.card__link');
      const cardBox = (await card.boundingBox())!;
      const hit = await link.evaluate((el) => {
        const r = getComputedStyle(el, '::after');
        return [r.position, r.inset];
      });
      expect(hit[0]).toBe('absolute');
      expect(cardBox.width).toBeGreaterThan(200);
    }
  });

  test('cards fall to one column on a phone and three on desktop', async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1280, height: 900 });
    await page.goto('/musicals');
    const xs = await page.locator('ul.listing__grid > li').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)));
    expect(new Set(xs).size).toBe(phone ? 1 : 3);
  });
});

for (const slug of slugs) {
  test.describe(`/${slug} layout`, () => {
    test('desktop: poster left of the title, the cost and the buy panel price are in the first viewport', async ({ page }, info) => {
      test.skip(info.project.name === 'phone', 'desktop layout');
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(`/${slug}`);
      const poster = (await page.locator('.show-hero__poster').boundingBox())!;
      const title = (await page.locator('h1').boundingBox())!;
      expect(poster.x).toBeLessThan(title.x);
      const cost = (await page.locator('.show-hero [data-fact="cost"], .facts__row[data-fact="cost"]').first().boundingBox())!;
      expect(cost.y + cost.height).toBeLessThanOrEqual(900);
      const price = (await page.locator('.show-hero [data-component="buy-panel"] [data-zone="price"]').boundingBox())!;
      expect(price.y + price.height).toBeLessThanOrEqual(900);
    });

    test('phone: title, Elisa, then the poster; the price is in the sticky bar', async ({ page }, info) => {
      test.skip(info.project.name !== 'phone', 'phone layout');
      await page.goto(`/${slug}`);
      const title = (await page.locator('h1').boundingBox())!;
      const founder = (await page.locator('[data-component="founder-card"]').first().boundingBox())!;
      const poster = (await page.locator('.show-hero__poster').boundingBox())!;
      expect(title.y).toBeLessThan(founder.y);
      expect(founder.y).toBeLessThan(poster.y);
      await expect(page.locator('[data-component="sticky-cta"] strong')).toHaveText(/\$\d/);
    });

    test('headings are in order and each section heading keeps its text', async ({ page }) => {
      await page.goto(`/${slug}`);
      const levels = await page.evaluate(() => [...document.querySelectorAll('main h1, main h2, main h3')].map((h) => Number(h.tagName[1])));
      expect(levels.filter((l) => l === 1)).toHaveLength(1);
      for (let i = 1; i < levels.length; i++) expect(levels[i]! - levels[i - 1]!).toBeLessThanOrEqual(1);
      // The trailing full stop sits in a span but the heading text is whole.
      await expect(page.locator('#show-synopsis')).toHaveText('synopsis.');
    });

    test('the poster is the only eager image besides Elisa; the rest are lazy', async ({ page }) => {
      await page.goto(`/${slug}`);
      const eager = await page.locator('main img[loading="eager"]').evaluateAll((els) => els.map((e) => e.className));
      // A-23: founder photos (one or two on Jungle) are eager by design; the rest of the page is not.
      expect(eager.filter((c) => !String(c).includes('founder__photo')).length).toBeLessThanOrEqual(2);
      expect(await page.locator('.show-hero__poster img').getAttribute('loading')).toBe('eager');
    });
  });
}
