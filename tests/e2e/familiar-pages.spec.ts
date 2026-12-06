// S-02b: the Familiar layout of the buy, product and other pages. Behaviour that the new layout must keep
// (checkout form, Turnstile and honeypot, persona rules, no sideways scroll) plus what it adds (grouped buy page,
// team layout). Runs on the phone (Pixel 7) and desktop (1280) projects.
import { test, expect, type Page } from '@playwright/test';
import { readFileSync, readdirSync } from 'node:fs';

const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const isPhone = (info: { project: { name: string } }) => info.project.name === 'phone';
const read = (p: string) => readFileSync(p, 'utf8');
const products = readdirSync('content/products')
  .filter((f) => f.endsWith('.md'))
  .map((f) => ({ sku: f.replace(/\.md$/, ''), md: read(`content/products/${f}`) }));
// C-18: products hidden from the buy page (hideFromBuyPage) are not listed.
const listed = products.filter((p) => !/^hideFromBuyPage:\s*true/m.test(p.md));
const withLabel = products.filter((p) => /^shopLabel:/m.test(p.md));
const withMusical = products.filter((p) => /^musical:/m.test(p.md));

test.beforeEach(async ({ page }) => {
  await page.route('https://i.ytimg.com/**', (r) => r.fulfill({ status: 200, contentType: 'image/gif', body: PIXEL }));
});

async function viewport(page: Page, info: { project: { name: string } }) {
  await page.setViewportSize(isPhone(info) ? { width: 390, height: 844 } : { width: 1280, height: 900 });
}

test.describe('S-02b buy page', () => {
  test('products are grouped under their musical, every row has a price, a name link to its page, a poster link and an Add to cart button (A-26)', async ({ page }, info) => {
    await viewport(page, info);
    await page.goto('/shopprimaryschoolmusicals');
    const rows = page.locator('[data-component="product-card"]');
    await expect(rows).toHaveCount(listed.length);
    for (const row of await rows.all()) {
      await expect(row.locator('[data-zone="price"]')).toHaveText(/\$\d/);
      await expect(row.locator('a.shop__link')).toHaveCount(1);
      await expect(row.locator('a.shop__poster')).toHaveCount(1);
      await expect(row.getByRole('button', { name: /^Add to cart/ })).toBeVisible();
    }
    // one group heading per musical that owns a product (C-18: the licence and generic perusal products are hidden, so there is no heading-less group)
    const musicals = new Set(withMusical.map((p) => p.md.match(/^musical:\s*"content\/musicals\/([^"]+)\.md"/m)![1]));
    await expect(page.locator('.shop__group-title')).toHaveCount(musicals.size);
    // the amber chip shows on exactly the products that carry a shop label
    await expect(page.locator('.chip--extra')).toHaveCount(withLabel.length);
    // the Add to cart button is a big tap target
    const btn = await rows.first().getByRole('button', { name: /^Add to cart/ }).boundingBox();
    expect(btn!.height).toBeGreaterThanOrEqual(44);
  });

  test('the first viewport has the phone and email', async ({ page }, info) => {
    await viewport(page, info);
    await page.goto('/shopprimaryschoolmusicals');
    for (const sel of ['[data-contact="phone"]', '[data-contact="email"]']) {
      const box = await page.locator(sel).first().boundingBox();
      expect(box && box.y < page.viewportSize()!.height).toBe(true);
    }
  });
});

test.describe('S-02b product page', () => {
  const pkg = products.find((p) => /^kind:\s*"package"/m.test(p.md))!;
  test('A-26: a package has no form: the price, a Buy link to the buy page and no sticky-bar form; the phone bar goes to the buy page', async ({ page }, info) => {
    await viewport(page, info);
    await page.goto(`/product-page/${pkg.sku}`);
    await expect(page.locator('main form')).toHaveCount(0);
    const buy = page.locator('[data-component="buy-panel"] a[data-buy-link]');
    await expect(buy).toHaveAttribute('href', `/shopprimaryschoolmusicals/#${pkg.sku}`);
    // the Buy button is a 44px-tall button
    const btn = await buy.boundingBox();
    expect(btn!.height).toBeGreaterThanOrEqual(44);
    await expect(page.locator('[data-component="sticky-cta"]')).toHaveCount(1);
    await expect(page.locator('[data-component="sticky-cta"] a')).toHaveAttribute('href', `/shopprimaryschoolmusicals/#${pkg.sku}`);
  });
});

test.describe('S-02b team page', () => {
  test('Elisa has a large photo, the role label sits above her name, and the others follow as cards', async ({ page }, info) => {
    await viewport(page, info);
    await page.goto('/ourteam');
    const lead = page.locator('[data-variant="lead"]');
    const photo = await lead.locator('img').boundingBox();
    expect(photo!.width).toBeGreaterThanOrEqual(isPhone(info) ? 120 : 300);
    const role = await lead.locator('.team__role').boundingBox();
    const name = await lead.locator('.team__name').boundingBox();
    expect(role!.y).toBeLessThan(name!.y);
    await expect(page.locator('[data-variant="card"]')).toHaveCount(readdirSync('content/team').filter((f) => f.endsWith('.md')).length - 1);
    // a portrait stands in only where a photo exists: no initial circle may carry text a screen reader reads
    await expect(page.locator('.others__initial:not([aria-hidden="true"])')).toHaveCount(0);
  });
});

test.describe('S-02b contact page', () => {
  test('the enquiry form keeps Turnstile and the honeypot, and shows the content labels', async ({ page }, info) => {
    await viewport(page, info);
    await page.goto('/contact-8');
    await expect(page.locator('.cf-turnstile')).toHaveCount(1);
    const trap = page.locator('.enquiry__trap');
    await expect(trap).toHaveAttribute('aria-hidden', 'true');
    await expect(trap.locator('input[name="website"]')).toHaveAttribute('tabindex', '-1');
    for (const id of ['name', 'school', 'email', 'subject', 'message']) {
      await expect(page.locator(`label[for="enquiry-${id}"]`)).toHaveText(/\S/);
    }
  });
});

test.describe('S-02b every page', () => {
  const urls = [
    '/shopprimaryschoolmusicals', `/product-page/${products[0]!.sku}`, '/ourteam', '/reviews', '/workshops', '/contact-8',
    '/blog', '/ourclients', '/submissions', '/videos', '/credits', '/request-invoice', '/thank-you', '/privacy', '/terms',
    ...readdirSync('content/posts').filter((f) => f.endsWith('.md')).slice(0, 1).map((f) => `/post/${f.replace(/\.md$/, '')}`),
  ];
  for (const url of urls) {
    test(`${url}: one h1, a title band or article heading, no sideways scroll, phone and email visible`, async ({ page }, info) => {
      await viewport(page, info);
      await page.goto(url);
      await expect(page.locator('main h1')).toHaveCount(1);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(over).toBeLessThanOrEqual(0);
      await expect(page.locator('[data-contact="phone"]').first()).toBeVisible();
      await expect(page.locator('[data-contact="email"]').first()).toBeVisible();
      // heading order: no level is skipped
      const levels = await page.locator('main h1, main h2, main h3, main h4').evaluateAll((els) => els.map((e) => Number(e.tagName[1])));
      for (let i = 1; i < levels.length; i++) expect(levels[i]! - levels[i - 1]!).toBeLessThanOrEqual(1);
    });
  }
});

test.describe('issue-46 credits page', () => {
  test('each group heading is bold and the names under it are regular weight', async ({ page }) => {
    await page.goto('/credits');
    const weights = await page.locator('.simple__text > p').evaluateAll((els) =>
      els.map((e) => ({ text: e.textContent, weight: Number(getComputedStyle(e).fontWeight) })));
    const headings = ['Writers', 'Composer', 'Choreographers', 'Photographer', 'Videographers'];
    for (const h of headings) expect(weights.find((w) => w.text === h)?.weight).toBeGreaterThanOrEqual(600);
    for (const w of weights.filter((w) => !headings.includes(w.text ?? ''))) expect(w.weight).toBeLessThan(600);
  });
});
