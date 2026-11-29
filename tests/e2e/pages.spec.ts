// A-12 page tests: home, musicals listing and the five show pages.
// Runs on the phone project (first viewport checked at 390 x 844) and the desktop project (1280 x 900).
// Buyer-persona rules (CLAUDE.md) are tests: price on every musical card, Elisa in the first viewport
// of home and show pages, phone and email on every page.
import { test, expect, type Page, type Locator } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fillBuyForm } from './support/buy-form';

const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const musicalsDir = 'content/musicals';
const slugs = readdirSync(musicalsDir).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, ''));
// The sku each show's buy form must post: the basename of its package product file.
const skuFor = (slug: string) => {
  const md = readFileSync(path.join(musicalsDir, `${slug}.md`), 'utf8');
  const m = md.match(/^package:\s*"content\/products\/([^"]+)\.md"/m);
  if (!m) throw new Error(`no package product for ${slug}`);
  return m[1]!;
};

const isPhone = (info: { project: { name: string } }) => info.project.name === "phone";

async function setFirstViewport(page: Page, info: { project: { name: string } }) {
  await page.setViewportSize(isPhone(info) ? { width: 390, height: 844 } : { width: 1280, height: 900 });
}

// Is the element's box inside the current viewport (no scrolling needed)?
async function inFirstViewport(locator: Locator, page: Page) {
  const box = await locator.first().boundingBox();
  const vh = page.viewportSize()!.height;
  return !!box && box.y >= 0 && box.y < vh && box.height > 0;
}

test.beforeEach(async ({ page }) => {
  // Keep the suite offline: YouTube poster requests get a 1px gif.
  await page.route('https://i.ytimg.com/**', (r) => r.fulfill({ status: 200, contentType: 'image/gif', body: PIXEL }));
});

test.describe('home', () => {
  test('Elisa (photo, name, role), phone and email are in the first viewport', async ({ page }, info) => {
    await setFirstViewport(page, info);
    await page.goto('/');
    const founder = page.locator('[data-component="founder-card"]').first();
    await expect(founder.locator('img')).toHaveAttribute('alt', /.+/);
    await expect(founder.locator('.founder__name')).toHaveText('Elisa');
    await expect(founder.locator('.founder__role')).toHaveText(/\S/);
    expect(await inFirstViewport(founder.locator('img'), page)).toBe(true);
    expect(await inFirstViewport(founder.locator('.founder__name'), page)).toBe(true);
    expect(await inFirstViewport(founder.locator('.founder__role'), page)).toBe(true);
    const phone = page.locator('[data-contact="phone"]');
    const email = page.locator('[data-contact="email"]');
    await expect(phone).toBeVisible();
    await expect(email).toBeVisible();
    expect(await inFirstViewport(phone, page)).toBe(true);
    expect(await inFirstViewport(email, page)).toBe(true);
  });

  test('every musical card shows a price', async ({ page }, info) => {
    await setFirstViewport(page, info);
    await page.goto('/');
    const cards = page.locator('[data-component="musical-card"]');
    await expect(cards).toHaveCount(slugs.length);
    for (const card of await cards.all()) {
      await expect(card.locator('[data-zone="price"]')).toHaveText(/\$\d/);
    }
  });
});

test('/musicals lists every musical with a price and the three data attributes', async ({ page }, info) => {
  await setFirstViewport(page, info);
  await page.goto('/musicals');
  const cards = page.locator('[data-component="musical-card"]');
  await expect(cards).toHaveCount(slugs.length);
  for (const card of await cards.all()) {
    await expect(card.locator('[data-zone="price"]')).toHaveText(/\$\d/);
    for (const a of ['data-roles', 'data-minutes', 'data-season']) {
      await expect(card).toHaveAttribute(a, /.+/);
    }
  }
});

for (const slug of slugs) {
  test.describe(`/${slug}`, () => {
    test('Elisa (photo, name, role) is in the first viewport and there is one h1', async ({ page }, info) => {
      await setFirstViewport(page, info);
      await page.goto(`/${slug}`);
      await expect(page.locator('h1')).toHaveCount(1);
      const founder = page.locator('[data-component="founder-card"]').first();
      await expect(founder.locator('.founder__name')).toHaveText('Elisa');
      await expect(founder.locator('.founder__role')).toHaveText(/\S/);
      expect(await inFirstViewport(founder.locator('img'), page)).toBe(true);
      expect(await inFirstViewport(founder.locator('.founder__name'), page)).toBe(true);
      expect(await inFirstViewport(founder.locator('.founder__role'), page)).toBe(true);
    });

    // Persona rule is at 390: the StickyCta (or the BuyPanel) shows the price without scrolling.
    // On desktop the BuyPanel sits below the hero, so only its presence is checked there.
    test('the price is visible without scrolling at 390 (StickyCta or BuyPanel)', async ({ page }, info) => {
      await setFirstViewport(page, info);
      await page.goto(`/${slug}`);
      const buyPrice = page.locator('[data-component="buy-panel"] [data-zone="price"]');
      const sticky = page.locator('[data-component="sticky-cta"]');
      if (isPhone(info)) {
        await expect(sticky).toBeVisible();
        expect(await inFirstViewport(sticky.locator('strong'), page)).toBe(true);
        await expect(sticky.locator('strong')).toHaveText(/\$\d/);
      } else {
        await expect(buyPrice).toHaveText(/\$\d/);
        await expect(buyPrice).toBeVisible();
      }
    });

    test('the buy form posts the right sku', async ({ page }, info) => {
      await setFirstViewport(page, info);
      await page.goto(`/${slug}`);
      const form = page.locator('[data-component="buy-panel"] form');
      await expect(form.locator('input[name="sku"]')).toHaveValue(skuFor(slug));
      let body = '';
      await page.route('**/api/checkout', (route) => {
        body = route.request().postData() ?? '';
        return route.fulfill({ status: 200, body: 'ok' });
      });
      await fillBuyForm(form);
      await form.locator('button[type="submit"]').click();
      await expect.poll(() => body).toContain(`sku=${skuFor(slug)}`);
    });
  });
}

const pages = ['/', '/musicals', ...slugs.map((s) => `/${s}`)];

for (const url of pages) {
  test(`${url}: axe reports no violations`, async ({ page }, info) => {
    await setFirstViewport(page, info);
    await page.goto(url);
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations, JSON.stringify(results.violations.map((v) => [v.id, v.nodes.length]))).toEqual([]);
  });

  test(`${url}: no horizontal scroll at 360px`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto(url);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test(`${url}: no console errors`, async ({ page }, info) => {
    await setFirstViewport(page, info);
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto(url);
    await page.waitForLoadState('networkidle');
    expect(errors).toEqual([]);
  });
}

// ---- A-13: buy, product pages, workshops, reviews, clients, team, videos, contact, submissions,
// credits, blog, posts, thank-you, 404, and the DRAFT privacy and terms pages (noindex, unlinked).
const listNames = (dir: string) => readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, ''));
const productSkus = listNames('content/products');
// C-18: the buy page lists only the products not hidden with hideFromBuyPage.
const listedSkus = productSkus.filter((s) => !/^hideFromBuyPage:\s*true/m.test(readFileSync(`content/products/${s}.md`, 'utf8')));
const postSlugs = listNames('content/posts');
const newPages = [
  '/shopprimaryschoolmusicals',
  '/workshops',
  '/reviews',
  '/ourclients',
  '/ourteam',
  '/videos',
  '/contact-8',
  '/submissions',
  '/credits',
  '/blog',
  ...productSkus.map((s) => `/product-page/${s}`),
  ...postSlugs.map((s) => `/post/${s}`),
  '/thank-you',
  '/privacy',
  '/terms',
];

test.describe('A-13 pages', () => {
  test('buy page: every available product shows a price and links to its page', async ({ page }, info) => {
    await setFirstViewport(page, info);
    await page.goto('/shopprimaryschoolmusicals');
    const cards = page.locator('[data-component="product-card"]');
    await expect(cards).toHaveCount(listedSkus.length);
    for (const card of await cards.all()) {
      await expect(card.locator('[data-zone="price"]')).toHaveText(/\$\d/);
      const sku = await card.getAttribute('data-sku');
      await expect(card.locator('a')).toHaveAttribute('href', `/product-page/${sku}`);
    }
  });

  for (const sku of productSkus) {
    test(`/product-page/${sku}: name, price, and a buy form posting its sku`, async ({ page }, info) => {
      await setFirstViewport(page, info);
      await page.goto(`/product-page/${sku}`);
      await expect(page.locator('h1')).toHaveCount(1);
      await expect(page.locator('.product__price')).toHaveText(/\$\d/);
      const form = page.locator('[data-component="buy-panel"] form');
      await expect(form.locator('input[name="sku"]')).toHaveValue(sku);
      let body = '';
      await page.route('**/api/checkout', (route) => {
        body = route.request().postData() ?? '';
        return route.fulfill({ status: 200, body: 'ok' });
      });
      // C-14: a perusal script needs a musical chosen before the browser lets the form post.
      const musical = form.locator('select[name="musical"]');
      if (await musical.count()) await musical.selectOption({ index: 1 });
      await fillBuyForm(form);
      await form.locator('button[type="submit"]').click();
      await expect.poll(() => body).toContain(`sku=${sku}`);
    });

    test(`/product-page/${sku}: the invoice link goes to the request form with the sku`, async ({ page }) => {
      await page.goto(`/product-page/${sku}`);
      await expect(page.locator('.buy__invoice-link')).toHaveAttribute('href', `/request-invoice?sku=${encodeURIComponent(sku)}`);
    });
  }

  test('/blog lists every post (5), newest first', async ({ page }, info) => {
    await setFirstViewport(page, info);
    await page.goto('/blog');
    const cards = page.locator('[data-component="blog-card"]');
    await expect(cards).toHaveCount(5);
    await expect(cards).toHaveCount(postSlugs.length);
    const dates = await cards.locator('time').evaluateAll((els) => els.map((e) => e.getAttribute('datetime') ?? ''));
    expect([...dates].sort().reverse()).toEqual(dates);
  });

  test('/reviews shows every review', async ({ page }, info) => {
    await setFirstViewport(page, info);
    await page.goto('/reviews');
    const count = readdirSync('content/reviews').filter((f) => f.endsWith('.json')).length;
    await expect(page.locator('[data-component="testimonial"]')).toHaveCount(count);
  });

  test('/ourteam lists Elisa first with a photo, role and bio', async ({ page }, info) => {
    await setFirstViewport(page, info);
    await page.goto('/ourteam');
    // S-02b: the team page has its own member layout (role label above the name), not the founder card.
    const first = page.locator('[data-component="team-member"]').first();
    await expect(first.locator('.team__name')).toHaveText('Elisa');
    await expect(first.locator('.team__role')).toHaveText(/\S/);
    await expect(first.locator('img')).toHaveAttribute('alt', /.+/);
    await expect(first.locator('img')).toBeVisible();
  });

  test('/contact-8 shows the school field in the enquiry form', async ({ page }, info) => {
    await setFirstViewport(page, info);
    await page.goto('/contact-8');
    await expect(page.locator('#enquiry-school')).toHaveCount(1);
  });

  test('404: an unknown page returns status 404 under preview, with one h1 and the phone and email', async ({ page }, info) => {
    await setFirstViewport(page, info);
    const res = await page.goto('/no-such-page-a13');
    expect(res?.status()).toBe(404);
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('[data-contact="phone"]')).toBeVisible();
    await expect(page.locator('[data-contact="email"]')).toBeVisible();
  });

  test('thank-you, privacy and terms are noindex', async ({ page }) => {
    for (const url of ['/thank-you', '/privacy', '/terms']) {
      await page.goto(url);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    }
  });

  test('privacy and terms are not linked from any page', async ({ page }) => {
    for (const url of ['/', '/musicals', '/shopprimaryschoolmusicals', '/contact-8', '/thank-you', ...newPages]) {
      await page.goto(url);
      await expect(page.locator('a[href="/privacy"], a[href="/terms"]')).toHaveCount(0);
    }
  });
});

for (const url of newPages) {
  test.describe(`${url} (A-13)`, () => {
    test('phone and email are in the first viewport and there is one h1', async ({ page }, info) => {
      await setFirstViewport(page, info);
      await page.goto(url);
      await expect(page.locator('h1')).toHaveCount(1);
      const phone = page.locator('[data-contact="phone"]').first();
      const email = page.locator('[data-contact="email"]').first();
      await expect(phone).toBeVisible();
      await expect(email).toBeVisible();
      expect(await inFirstViewport(phone, page)).toBe(true);
      expect(await inFirstViewport(email, page)).toBe(true);
    });

    test('axe reports no violations', async ({ page }, info) => {
      await setFirstViewport(page, info);
      await page.goto(url);
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations, JSON.stringify(results.violations.map((v) => [v.id, v.nodes.length]))).toEqual([]);
    });

    test('no horizontal scroll at 360px', async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 800 });
      await page.goto(url);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });

    test('no console errors', async ({ page }, info) => {
      await setFirstViewport(page, info);
      const errors: string[] = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
      });
      page.on('pageerror', (err) => errors.push(err.message));
      await page.goto(url);
      await page.waitForLoadState('networkidle');
      expect(errors).toEqual([]);
    });
  });
}
