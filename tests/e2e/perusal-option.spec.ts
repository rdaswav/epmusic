// C-18 / A-26: the perusal script is bought per musical on the buy page (only where a perusal PDF is mapped), as a cart line
// carrying the musical; musical pages no longer have a perusal form. The buy list has a perusal row per such musical and no
// generic perusal or extra-licence row, and the hidden products' pages are noindex and out of the sitemap and the menus.
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readdirSync, readFileSync } from 'node:fs';
import { PERUSAL, seedCart, storedCart } from './support/cart';

const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const perusalMd = readFileSync('content/products/perusal-scripts-1.md', 'utf8');
const mapped = [...perusalMd.matchAll(/musical:\s*"content\/musicals\/([^"]+)\.md"/g)].map((m) => m[1]!);
const allSlugs = readdirSync('content/musicals').filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, ''));
const unmapped = allSlugs.filter((s) => !mapped.includes(s));
const price = (md: string) => `$${md.match(/^price:\s*(\d+)/m)![1]}`;
// The sentence read from the product's own description (the page must show exactly this).
const explanation = perusalMd.split('---').slice(2).join('---').match(/[^.]*subtracted[^.]*\./)![0].trim();
const HIDDEN = ['perusal-scripts-1', 'additional-performing-rights-licence'];

test.beforeEach(async ({ page }) => {
  await page.route('https://i.ytimg.com/**', (r) => r.fulfill({ status: 200, contentType: 'image/gif', body: PIXEL }));
  await page.route('https://challenges.cloudflare.com/**', (r) => r.abort());
});

const isPhone = (info: { project: { name: string } }) => info.project.name === 'phone';
const size = (page: Page, info: { project: { name: string } }) =>
  page.setViewportSize(isPhone(info) ? { width: 390, height: 844 } : { width: 1280, height: 900 });
const prow = (page: Page, slug: string) => page.locator(`[data-component="perusal-row"][data-musical="${slug}"]`);

test('the mapping is what the test expects (two musicals today, three without a PDF)', () => {
  expect(mapped.sort()).toEqual(['the-talent-show', 'whenigrowup']);
  expect(unmapped.sort()).toEqual(['christmasmusical', 'itsajungleoutthere', 'the-prize']);
});

for (const slug of allSlugs) {
  test(`/${slug} has no perusal block or form on the musical page (A-26); the package price and Buy button stay in the first viewport`, async ({ page }, info) => {
    test.skip(isPhone(info), 'desktop rule (A-22)');
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/${slug}`);
    await expect(page.locator('[data-component="perusal-buy"]')).toHaveCount(0);
    await expect(page.locator('#perusal')).toHaveCount(0);
    await expect(page.getByText('Buy perusal script')).toHaveCount(0);
    const p = (await page.locator('.show-hero [data-component="buy-panel"] [data-zone="price"]').boundingBox())!;
    expect(p.y + p.height, slug).toBeLessThanOrEqual(900);
    const founder = (await page.locator('[data-component="founder-card"]').first().boundingBox())!;
    expect(founder.y, slug).toBeLessThan(900);
  });
}

test.describe('buy list', () => {
  test('each musical with a perusal PDF has a perusal row inside its group, with its price and the explanation; no generic or licence row', async ({ page }, info) => {
    await size(page, info);
    await page.goto('/shopprimaryschoolmusicals');
    await expect(page.locator('[data-component="perusal-row"]')).toHaveCount(mapped.length);
    for (const slug of mapped) {
      const row = prow(page, slug);
      await expect(row).toHaveCount(1);
      await expect(row.locator('[data-zone="price"]')).toHaveText(price(perusalMd));
      await expect(row.locator('.shop__explain')).toHaveText(explanation);
      await expect(row.locator('h3')).toHaveText('Perusal Scripts');
      await expect(row.locator('a.shop__poster')).toHaveCount(1);
      const group = page.locator('.shop__group', { has: page.locator(`.shop__group-link[href="/${slug}"]`) });
      await expect(group.locator('[data-component="perusal-row"]')).toHaveCount(1);
    }
    for (const slug of unmapped) await expect(prow(page, slug)).toHaveCount(0);
    for (const sku of HIDDEN) await expect(page.locator(`[data-component="product-card"][data-sku="${sku}"]`)).toHaveCount(0);
    await expect(page.locator('main')).not.toContainText('Additional Performing Rights Licence');
    await expect(page.locator('.shop__group--plain')).toHaveCount(0);
    // the perusal row sits after the musical's own products
    const last = await page.locator('.shop__group', { has: page.locator('.shop__group-link[href="/the-talent-show"]') }).locator('li.shop__item').last().getAttribute('data-component');
    expect(last).toBe('perusal-row');
  });

  test('Add to cart on a perusal row stores the perusal product with that musical', async ({ page }, info) => {
    await size(page, info);
    await page.goto('/shopprimaryschoolmusicals');
    await prow(page, 'the-talent-show').getByRole('button', { name: /^Add to cart/ }).click();
    expect(await storedCart(page)).toEqual({ items: [{ sku: PERUSAL, musical: 'the-talent-show' }] });
  });

  test('a perusal line in the cart shows its musical and goes to the Worker with it', async ({ page }, info) => {
    await size(page, info);
    await seedCart(page, [{ sku: PERUSAL, musical: 'whenigrowup' }]);
    const seen: string[] = [];
    await page.route('**/api/checkout', (r) => { seen.push(r.request().postData() ?? ''); return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ url: '/thank-you/' }) }); });
    await page.goto('/cart/');
    await expect(page.locator('[data-line] [data-f="detail"]')).toHaveText('When I Grow Up');
    await page.goto('/checkout/');
    await page.locator('input[name="school"]').fill('St Test');
    await page.locator('input[name="contactName"]').fill('Pat');
    await page.locator('input[name="email"]').fill('pat@school.example');
    await page.locator('select[name="state"]').selectOption('vic');
    await page.locator('select[name="howHeard"]').selectOption('google');
    await page.getByRole('button', { name: 'Pay by card' }).click();
    await expect.poll(() => seen.length).toBe(1);
    expect(JSON.parse(seen[0]).items).toEqual([{ sku: PERUSAL, musical: 'whenigrowup' }]);
  });

  test('no accessibility violations', async ({ page }, info) => {
    await size(page, info);
    await page.goto('/shopprimaryschoolmusicals');
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations, JSON.stringify(results.violations.map((v) => [v.id, v.nodes.length]))).toEqual([]);
  });
});

test.describe('hidden products', () => {
  for (const sku of HIDDEN) {
    test(`/product-page/${sku}/ stays reachable, is noindex, is not in the sitemap and no menu links to it`, async ({ page, request }) => {
      const res = await page.goto(`/product-page/${sku}/`);
      expect(res!.status()).toBe(200);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
      await expect(page.locator('h1')).toHaveCount(1);
      const index = await (await request.get('/sitemap-index.xml')).text();
      const maps = [...index.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]!).pathname);
      for (const m of maps) expect(await (await request.get(m)).text()).not.toContain(`/product-page/${sku}`);
      await expect(page.locator(`header a[href*="${sku}"], footer a[href*="${sku}"], nav a[href*="${sku}"]`)).toHaveCount(0);
    });
  }

  test('the other product pages are still indexable', async ({ page }) => {
    await page.goto('/product-page/the-talent-show-musical-package/');
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  });

  test('the perusal product page has no form; its Buy button goes to the buy page where a musical is chosen', async ({ page }) => {
    await page.goto('/product-page/perusal-scripts-1/');
    await expect(page.locator('main form')).toHaveCount(0);
    await expect(page.locator('a[data-buy-link]')).toHaveAttribute('href', '/shopprimaryschoolmusicals/');
  });

  test('the licence conditions page still shows the conditions and the invoice link', async ({ page }) => {
    await page.goto('/product-page/additional-performing-rights-licence/');
    await expect(page.locator('.buy__conditions li').first()).toBeVisible();
    await expect(page.locator('.buy__invoice-link')).toHaveAttribute('href', '/request-invoice?sku=additional-performing-rights-licence');
  });
});
