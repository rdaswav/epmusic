// A-12 page tests: home, musicals listing and the five show pages.
// Runs on the phone project (first viewport checked at 390 x 844) and the desktop project (1280 x 900).
// Buyer-persona rules (CLAUDE.md) are tests: price on every musical card, Elisa in the first viewport
// of home and show pages, phone and email on every page.
import { test, expect, type Page, type Locator } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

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
