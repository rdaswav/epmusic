// C-18: the perusal script is a buy option on each musical's page (only where a perusal PDF is mapped), the buy list
// has a perusal row per such musical and no generic perusal or extra-licence row, and the hidden products' pages are
// noindex and out of the sitemap and the menus. The checkout endpoint is intercepted: no real service is called.
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readdirSync, readFileSync } from 'node:fs';
import { fillBuyForm } from './support/buy-form';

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
});

const isPhone = (info: { project: { name: string } }) => info.project.name === 'phone';
const size = (page: Page, info: { project: { name: string } }) =>
  page.setViewportSize(isPhone(info) ? { width: 390, height: 844 } : { width: 1280, height: 900 });
const block = (page: Page) => page.locator('[data-component="perusal-buy"]');

async function capture(page: Page) {
  const seen: string[] = [];
  await page.route('**/api/checkout', (route) => {
    seen.push(route.request().postData() ?? '');
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ url: '/thank-you/' }) });
  });
  return seen;
}

test('the mapping is what the test expects (two musicals today, three without a PDF)', () => {
  expect(mapped.sort()).toEqual(['the-talent-show', 'whenigrowup']);
  expect(unmapped.sort()).toEqual(['christmasmusical', 'itsajungleoutthere', 'the-prize']);
});

for (const slug of mapped) {
  test.describe(`/${slug}: perusal option`, () => {
    test('shows the heading, price, the explanation from the content and the button, below the package panel', async ({ page }, info) => {
      await size(page, info);
      await page.goto(`/${slug}`);
      const b = block(page);
      await expect(b).toHaveCount(1);
      await expect(b.getByRole('heading', { level: 2 })).toHaveText('Perusal Scripts');
      await expect(b.locator('[data-zone="price"]')).toHaveText(price(perusalMd));
      await expect(b.locator('.buy__explain')).toHaveText(explanation);
      await expect(b.locator('summary')).toBeVisible();
      // The form is not shown until the button is used; only the one explanation sentence is shown.
      await expect(b.locator('form')).toBeHidden();
      // Secondary: it follows the package panel, which keeps the price and Buy button in the first viewport.
      const pkg = (await page.locator('.show-hero [data-component="buy-panel"]').boundingBox())!;
      const per = (await b.boundingBox())!;
      expect(per.y).toBeGreaterThanOrEqual(pkg.y + pkg.height - 1);
      if (!isPhone(info)) {
        const pkgPrice = (await page.locator('.show-hero [data-component="buy-panel"] [data-zone="price"]').boundingBox())!;
        expect(pkgPrice.y + pkgPrice.height).toBeLessThanOrEqual(900);
      }
      // One package panel, one perusal block, with their own ids.
      await expect(page.locator('#buy')).toHaveCount(1);
      await expect(page.locator('#perusal')).toHaveCount(1);
    });

    test('the button opens the reduced form with this musical fixed; empty answers are refused with messages', async ({ page }, info) => {
      await size(page, info);
      const seen = await capture(page);
      await page.goto(`/${slug}`);
      const b = block(page);
      await b.locator('summary').click();
      const f = b.locator('form');
      await expect(f).toBeVisible();
      // The button is replaced by the form, whose own button has the same words; the first question has the focus.
      await expect(f.locator('input[name="school"]')).toBeFocused();
      const names = await f.locator('input:not([type="hidden"]), select').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).name));
      expect(names).toEqual(['school', 'contactName', 'email', 'howHeard', 'howHeardOther']);
      await expect(f.locator('input[name="sku"]')).toHaveValue('perusal-scripts-1');
      await expect(f.locator('input[name="musical"]')).toHaveValue(slug);
      await expect(f.locator('select[name="musical"]')).toHaveCount(0);
      await f.locator('button[type="submit"]').click();
      expect(seen).toHaveLength(0);
      await expect(f.locator('[data-error-for="school"]')).toHaveText('Please enter the school or organisation name.');
      await expect(f.locator('[name="school"]')).toHaveAttribute('aria-invalid', 'true');
      await expect(f.locator('[name="school"]')).toBeFocused();
    });

    test('a filled-in form posts the perusal sku and this musical, then goes to the returned address', async ({ page }, info) => {
      await size(page, info);
      const seen = await capture(page);
      await page.goto(`/${slug}`);
      const b = block(page);
      await b.locator('summary').click();
      const f = b.locator('form');
      await fillBuyForm(f);
      await f.locator('button[type="submit"]').click();
      await expect.poll(() => seen.length).toBe(1);
      const body = new URLSearchParams(seen[0]);
      expect(body.get('sku')).toBe('perusal-scripts-1');
      expect(body.get('musical')).toBe(slug);
      expect(body.get('school')).toBe('Test Primary School');
      await page.waitForURL('**/thank-you/');
    });

    test('no accessibility violations on the page with the form open', async ({ page }, info) => {
      await size(page, info);
      await page.goto(`/${slug}`);
      await block(page).locator('summary').click();
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations, JSON.stringify(results.violations.map((v) => [v.id, v.nodes.length]))).toEqual([]);
    });
  });
}

for (const slug of unmapped) {
  test(`/${slug} has no perusal option (no PDF is mapped)`, async ({ page }, info) => {
    await size(page, info);
    await page.goto(`/${slug}`);
    await expect(page.locator('[data-component="perusal-buy"]')).toHaveCount(0);
    await expect(page.locator('#perusal')).toHaveCount(0);
    await expect(page.getByText('Buy perusal script')).toHaveCount(0);
    // The package is untouched.
    await expect(page.locator('.show-hero [data-component="buy-panel"] form input[name="sku"]')).toHaveCount(1);
  });
}

test('every show page keeps the package price and Buy button in the first 900px at 1280', async ({ page }, info) => {
  test.skip(isPhone(info), 'desktop rule (A-22)');
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const slug of allSlugs) {
    await page.goto(`/${slug}`);
    const p = (await page.locator('.show-hero [data-component="buy-panel"] [data-zone="price"]').boundingBox())!;
    expect(p.y + p.height, slug).toBeLessThanOrEqual(900);
    const founder = (await page.locator('[data-component="founder-card"]').first().boundingBox())!;
    expect(founder.y, slug).toBeLessThan(900);
  }
});

test('phone: the fixed buy bar steps aside while the perusal block is on screen and returns after', async ({ page }, info) => {
  test.skip(!isPhone(info), 'phone only');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/the-talent-show');
  const bar = page.locator('[data-component="sticky-cta"]');
  await expect(bar).toBeVisible();
  await expect(bar.locator('a')).toHaveAttribute('href', '#buy');
  await block(page).scrollIntoViewIfNeeded();
  await expect(bar).toBeHidden();
  await block(page).locator('summary').click();
  await expect(bar).toBeHidden();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(bar).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(bar).toBeVisible();
});

test.describe('buy list', () => {
  test('each musical with a perusal PDF has a perusal row with its price linking to the perusal block; no generic or licence row', async ({ page }, info) => {
    await size(page, info);
    await page.goto('/shopprimaryschoolmusicals');
    const rows = page.locator('[data-component="perusal-row"]');
    await expect(rows).toHaveCount(mapped.length);
    for (const slug of mapped) {
      const row = page.locator(`[data-component="perusal-row"][data-musical="${slug}"]`);
      await expect(row).toHaveCount(1);
      await expect(row.locator('[data-zone="price"]')).toHaveText(price(perusalMd));
      await expect(row.locator('a')).toHaveCount(1);
      await expect(row.locator('a')).toHaveAttribute('href', `/${slug}/#perusal`);
      await expect(row.locator('a')).toHaveText('Perusal Scripts');
      // inside this musical's group
      const group = page.locator('.shop__group', { has: page.locator(`.shop__group-link[href="/${slug}"]`) });
      await expect(group.locator('[data-component="perusal-row"]')).toHaveCount(1);
    }
    for (const slug of unmapped) await expect(page.locator(`[data-component="perusal-row"][data-musical="${slug}"]`)).toHaveCount(0);
    // no generic perusal row, no licence row, no group without a heading
    for (const sku of HIDDEN) await expect(page.locator(`[data-component="product-card"][data-sku="${sku}"]`)).toHaveCount(0);
    await expect(page.locator('main')).not.toContainText('Additional Performing Rights Licence');
    await expect(page.locator('.shop__group--plain')).toHaveCount(0);
    // the perusal row sits after the musical's own products
    const last = await page.locator('.shop__group', { has: page.locator('.shop__group-link[href="/the-talent-show"]') }).locator('li.shop__item').last().getAttribute('data-component');
    expect(last).toBe('perusal-row');
  });

  test('a perusal row opens the musical page at the perusal block', async ({ page }, info) => {
    await size(page, info);
    await page.goto('/shopprimaryschoolmusicals');
    await page.locator('[data-component="perusal-row"][data-musical="the-talent-show"] a').click();
    await expect(page).toHaveURL(/\/the-talent-show\/#perusal$/);
    await expect(block(page)).toBeInViewport();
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

  test('the perusal product page can still sell, for a chosen musical (old links stay useful)', async ({ page }) => {
    const seen = await capture(page);
    await page.goto('/product-page/perusal-scripts-1/');
    const f = page.locator('[data-component="buy-panel"] form');
    expect(await f.locator('select[name="musical"] option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))).toEqual(['', ...mapped]);
    await f.locator('select[name="musical"]').selectOption('the-talent-show');
    await fillBuyForm(f);
    await f.locator('button[type="submit"]').click();
    await expect.poll(() => seen.length).toBe(1);
    expect(new URLSearchParams(seen[0]).get('musical')).toBe('the-talent-show');
  });

  test('the licence conditions page still shows the conditions and the invoice link', async ({ page }) => {
    await page.goto('/product-page/additional-performing-rights-licence/');
    await expect(page.locator('.buy__conditions li').first()).toBeVisible();
    await expect(page.locator('.buy__invoice-link')).toHaveAttribute('href', '/request-invoice?sku=additional-performing-rights-licence');
  });
});
