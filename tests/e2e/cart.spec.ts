// A-26: Elisa's buy flow. Musical pages only have a Buy button (to the buy page); the buy page lists the products with small
// portrait posters and an Add to cart button; the cart is kept in the browser; one purchase form page asks the questions once.
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readdirSync, readFileSync } from 'node:fs';
import { PERUSAL, PRIZE_CHOREO, PRIZE_PKG, seedCart, storedCart } from './support/cart';

const BUY = '/shopprimaryschoolmusicals/';
const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const slugs = readdirSync('content/musicals').filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, ''));
const isPhone = (info: { project: { name: string } }) => info.project.name === 'phone';
const prizeMd = readFileSync('content/products/the-prize-complete-musical-package.md', 'utf8');
const price = (md: string) => Number(md.match(/^price:\s*(\d+)/m)![1]);
const PKG_PRICE = price(prizeMd);
const CHOREO_PRICE = price(readFileSync('content/products/the-prize-choreography-video.md', 'utf8'));
const PERUSAL_PRICE = price(readFileSync('content/products/perusal-scripts-1.md', 'utf8'));
const EXTRA_PRICE = price(readFileSync('content/products/additional-performing-rights-licence.md', 'utf8'));

test.beforeEach(async ({ page }) => {
  await page.route('https://i.ytimg.com/**', (r) => r.fulfill({ status: 200, contentType: 'image/gif', body: PIXEL }));
  await page.route('https://challenges.cloudflare.com/**', (r) => r.abort());
});

const row = (page: Page, sku: string) => page.locator(`[data-component="product-card"][data-sku="${sku}"]`);
const count = (page: Page) => page.locator('header [data-cart-count]');

test.describe('musical pages: only a Buy button', () => {
  for (const slug of slugs) {
    test(`/${slug}/ has no purchase form; its Buy button and price lead to the buy page`, async ({ page }) => {
      await page.goto(`/${slug}/`);
      await expect(page.locator('main form')).toHaveCount(0);
      await expect(page.locator('form[data-checkout]')).toHaveCount(0);
      await expect(page.locator('input[name="school"], select[name="performances"], select[name="howHeard"]')).toHaveCount(0);
      await expect(page.locator('[data-component="perusal-buy"], #perusal, details[data-reveal]')).toHaveCount(0);
      const panel = page.locator('.show-hero [data-component="buy-panel"]');
      await expect(panel.locator('[data-zone="price"]')).toHaveText(/^\$\d+/);
      const buy = panel.locator('a[data-buy-link]');
      await expect(buy).toHaveCount(1);
      await expect(buy).toHaveAttribute('href', /^\/shopprimaryschoolmusicals\/#[a-z0-9-]+$/);
      await buy.click();
      await expect(page).toHaveURL(/\/shopprimaryschoolmusicals\/#/);
      await expect(page.locator(':target')).toHaveAttribute('data-component', 'product-card');
    });
  }

  test('the choreography button goes straight to the buy page, and the phone bar leads there too', async ({ page }, info) => {
    await page.goto('/the-prize/');
    await expect(page.locator('.show-choreo__buy')).toHaveAttribute('href', `${BUY}#${PRIZE_CHOREO}`);
    if (isPhone(info)) await expect(page.locator('[data-component="sticky-cta"] a')).toHaveAttribute('href', `${BUY}#${PRIZE_PKG}`);
  });

  test('a product page has no form either; its Buy button goes to the buy page', async ({ page }) => {
    await page.goto(`/product-page/${PRIZE_PKG}/`);
    await expect(page.locator('main form')).toHaveCount(0);
    await expect(page.locator('a[data-buy-link]')).toHaveAttribute('href', `${BUY}#${PRIZE_PKG}`);
    // The extra licence cannot be bought from the cart: no Buy button, only the invoice link.
    await page.goto('/product-page/additional-performing-rights-licence/');
    await expect(page.locator('a[data-buy-link]')).toHaveCount(0);
    await expect(page.locator('.buy__invoice-link')).toHaveAttribute('href', '/request-invoice?sku=additional-performing-rights-licence');
  });
});

test.describe('buy page', () => {
  test('has no form; every product has a small portrait poster in its own shape that opens the full-size poster, and an Add to cart button', async ({ page }) => {
    await page.goto(BUY);
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('main form')).toHaveCount(0);
    const cards = page.locator('[data-component="product-card"]');
    const n = await cards.count();
    expect(n).toBeGreaterThanOrEqual(9);
    for (let i = 0; i < n; i++) {
      const c = cards.nth(i);
      const link = c.locator('a.shop__poster');
      await expect(link).toHaveCount(1);
      await expect(link).toHaveAttribute('href', /^\/uploads\/.+\.(png|jpe?g)$/);
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('aria-label', /^View the full-size poster: /);
      await expect(c.getByRole('button', { name: /^Add to cart/ })).toHaveCount(1);
      await expect(c.locator('[data-zone="price"]')).toHaveText(/^\$\d+/);
      const img = link.locator('img');
      await img.scrollIntoViewIfNeeded();
      await expect.poll(() => img.evaluate((e) => (e as HTMLImageElement).complete && (e as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      const shape = await img.evaluate((e) => {
        const i = e as HTMLImageElement; const r = i.getBoundingClientRect();
        return { w: r.width, h: r.height, nat: i.naturalWidth / i.naturalHeight, fit: getComputedStyle(i).objectFit };
      });
      expect(shape.w, 'small').toBeLessThanOrEqual(80);
      expect(shape.h, 'portrait').toBeGreaterThan(shape.w);
      expect(shape.fit, 'not cropped').not.toBe('cover');
      expect(Math.abs(shape.w / shape.h - shape.nat), 'original shape').toBeLessThan(0.02);
    }
  });

  test('clicking a poster opens the full-size poster file', async ({ page, context }) => {
    await page.goto(BUY);
    const href = await row(page, PRIZE_PKG).locator('a.shop__poster').getAttribute('href');
    const [popup] = await Promise.all([context.waitForEvent('page'), row(page, PRIZE_PKG).locator('a.shop__poster').click()]);
    expect(new URL(popup.url()).pathname).toBe(href);
    const size = await popup.evaluate(() => { const i = document.querySelector('img')!; return [i.naturalWidth, i.naturalHeight]; });
    expect(size[1]).toBeGreaterThan(size[0]);
    expect(size[0]).toBeGreaterThan(1000);
  });

  test('a package chooses its number of performances here, counted per package (settings: 2 included, up to 6)', async ({ page }) => {
    await page.goto(BUY);
    const sel = row(page, PRIZE_PKG).locator('select[name="performances"]');
    expect(await sel.locator('option').allTextContents()).toEqual(['2 (Included in package)', '3', '4', '5', '6']);
    await expect(row(page, PRIZE_PKG).locator('[data-zone="extra-price"]')).toHaveText(`$${EXTRA_PRICE} AUD per extra performance`);
    await expect(row(page, PRIZE_CHOREO).locator('select')).toHaveCount(0);
  });

  test('one perusal block with a musical drop-down; the generic perusal product and the licence are not listed as products', async ({ page }) => {
    await page.goto(BUY);
    const rows = page.locator('[data-component="perusal-row"]');
    await expect(rows).toHaveCount(1);
    await expect(rows.locator('[data-zone="price"]')).toHaveText(`$${PERUSAL_PRICE} AUD`);
    await expect(rows.locator('.shop__explain')).toContainText('subtracted');
    expect(await rows.locator('select[name="musical"] option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))).toEqual(['the-talent-show', 'whenigrowup', 'christmasmusical']);
    await expect(page.locator('[data-component="product-card"][data-sku="additional-performing-rights-licence"]')).toHaveCount(0);
    await expect(page.locator('[data-component="product-card"][data-sku="perusal-scripts-1"]')).toHaveCount(0);
  });

  test('Add to cart stores the product (no price), shows the message and link, and the header count follows', async ({ page }) => {
    await page.goto(BUY);
    await expect(count(page)).toBeHidden();
    await row(page, PRIZE_CHOREO).getByRole('button', { name: /^Add to cart/ }).click();
    await expect(row(page, PRIZE_CHOREO).locator('[data-feedback]')).toContainText('Added to your cart.');
    await expect(row(page, PRIZE_CHOREO).getByRole('link', { name: 'View your cart' })).toHaveAttribute('href', '/cart/');
    await expect(count(page)).toHaveText('(1)');
    expect(await storedCart(page)).toEqual({ items: [{ sku: PRIZE_CHOREO }] });
    await row(page, PRIZE_PKG).locator('select[name="performances"]').selectOption('4');
    await row(page, PRIZE_PKG).getByRole('button', { name: /^Add to cart/ }).click();
    await page.locator('[data-component="perusal-row"] select[name="musical"]').selectOption('whenigrowup');
    await page.locator('[data-component="perusal-row"]').getByRole('button', { name: /^Add to cart/ }).click();
    await expect(count(page)).toHaveText('(3)');
    expect(await storedCart(page)).toEqual({ items: [{ sku: PRIZE_CHOREO }, { sku: PRIZE_PKG, performances: 4 }, { sku: PERUSAL, musical: 'whenigrowup' }] });
    // Nothing else is stored, and it stays after a reload.
    expect(JSON.stringify(await storedCart(page))).not.toMatch(/price|name|amount|\$/i);
    await page.reload();
    await expect(count(page)).toHaveText('(3)');
  });

  test('adding the same product twice says so, and does not add a second line; the perusal scripts of two musicals are two products', async ({ page }) => {
    await page.goto(BUY);
    const add = row(page, PRIZE_CHOREO).getByRole('button', { name: /^Add to cart/ });
    await add.click();
    await add.click();
    await expect(row(page, PRIZE_CHOREO).locator('[data-feedback]')).toContainText('That product is already in your cart.');
    await expect(count(page)).toHaveText('(1)');
    const pick = page.locator('[data-component="perusal-row"] select[name="musical"]');
    const addPerusal = page.locator('[data-component="perusal-row"]').getByRole('button', { name: /^Add to cart/ });
    await pick.selectOption('whenigrowup');
    await addPerusal.click();
    await pick.selectOption('the-talent-show');
    await addPerusal.click();
    await expect(count(page)).toHaveText('(3)');
  });

  test('works when storage is blocked: nothing throws, the cart lives for this page view', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } });
    });
    await page.goto(BUY);
    await row(page, PRIZE_CHOREO).getByRole('button', { name: /^Add to cart/ }).click();
    await expect(row(page, PRIZE_CHOREO).locator('[data-feedback]')).toContainText('Added to your cart.');
    await expect(count(page)).toHaveText('(1)');
    await page.goto('/cart/');
    await expect(page.locator('[data-zone="empty"]')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('no accessibility violations and nothing scrolls sideways', async ({ page }, info) => {
    await page.goto(BUY);
    await row(page, PRIZE_PKG).getByRole('button', { name: /^Add to cart/ }).click();
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations, JSON.stringify(results.violations.map((v) => [v.id, v.nodes.length]))).toEqual([]);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    if (isPhone(info)) expect((await page.viewportSize())!.width).toBeLessThanOrEqual(412);
  });

  test('at 390 px a row keeps its poster small and its button full width inside the card', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(BUY);
    const r = (await row(page, PRIZE_PKG).boundingBox())!;
    const poster = (await row(page, PRIZE_PKG).locator('a.shop__poster').boundingBox())!;
    const btn = (await row(page, PRIZE_PKG).getByRole('button', { name: /^Add to cart/ }).boundingBox())!;
    expect(poster.width).toBeLessThanOrEqual(72);
    expect(btn.x + btn.width).toBeLessThanOrEqual(r.x + r.width + 1);
    expect(btn.height).toBeGreaterThanOrEqual(44);
  });
});

test.describe('cart page', () => {
  test('is noindex, has one h1, and says the cart is empty with a way back to the buy page', async ({ page }) => {
    await page.goto('/cart/');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
    await expect(page).toHaveTitle('Your cart | EPmusic');
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('[data-zone="empty"]')).toContainText('Your cart is empty.');
    await expect(page.locator('[data-zone="empty"] a')).toHaveAttribute('href', BUY);
    await expect(page.locator('[data-zone="full"]')).toBeHidden();
    await expect(page.locator('header a[href^="tel:"]')).toBeVisible();
    await expect(page.locator('header a[href^="mailto:"]')).toBeVisible();
  });

  test('lists the lines with their amounts, per-package performances and the order total; the link goes to the checkout page', async ({ page }) => {
    await seedCart(page, [{ sku: PRIZE_PKG, performances: 4 }, { sku: PRIZE_CHOREO }, { sku: PERUSAL, musical: 'the-talent-show' }]);
    await page.goto('/cart/');
    const lines = page.locator('[data-zone="full"] [data-line]');
    await expect(lines).toHaveCount(3);
    await expect(lines.nth(0).locator('[data-f="name"]')).toHaveText('The Prize - Musical Package');
    await expect(lines.nth(0).locator('select')).toHaveValue('4');
    await expect(lines.nth(0).locator('[data-f="extra"]')).toHaveText(`$${EXTRA_PRICE} AUD per extra performance`);
    await expect(lines.nth(0).locator('[data-f="amount"]')).toHaveText(`$${PKG_PRICE + 2 * EXTRA_PRICE} AUD`);
    await expect(lines.nth(1).locator('[data-f="amount"]')).toHaveText(`$${CHOREO_PRICE} AUD`);
    await expect(lines.nth(1).locator('select')).toHaveCount(0);
    await expect(lines.nth(2).locator('[data-f="detail"]')).toHaveText('The Talent Show');
    await expect(lines.nth(2).locator('[data-f="amount"]')).toHaveText(`$${PERUSAL_PRICE} AUD`);
    await expect(page.locator('[data-zone="total"]')).toHaveText(`$${PKG_PRICE + 2 * EXTRA_PRICE + CHOREO_PRICE + PERUSAL_PRICE} AUD`);
    await expect(page.getByRole('link', { name: 'Continue to checkout' })).toHaveAttribute('href', '/checkout/');
    await page.getByRole('link', { name: 'Continue to checkout' }).click();
    await expect(page).toHaveURL(/\/checkout\/$/);
    await expect(page.locator('[data-component="checkout-form"] [data-line]')).toHaveCount(3);
  });

  test('changing a package\'s performances updates its amount, the total and the stored cart', async ({ page }) => {
    await seedCart(page, [{ sku: PRIZE_PKG }, { sku: PRIZE_CHOREO }]);
    await page.goto('/cart/');
    const first = page.locator('[data-line]').first();
    await expect(first.locator('[data-f="amount"]')).toHaveText(`$${PKG_PRICE} AUD`);
    expect(await first.locator('select option').allTextContents()).toEqual(['2 (Included in package)', '3', '4', '5', '6']);
    await first.locator('select').selectOption('6');
    await expect(page.locator('[data-line]').first().locator('[data-f="amount"]')).toHaveText(`$${PKG_PRICE + 4 * EXTRA_PRICE} AUD`);
    await expect(page.locator('[data-zone="total"]')).toHaveText(`$${PKG_PRICE + 4 * EXTRA_PRICE + CHOREO_PRICE} AUD`);
    expect(await storedCart(page)).toEqual({ items: [{ sku: PRIZE_PKG, performances: 6 }, { sku: PRIZE_CHOREO }] });
    await page.reload();
    await expect(page.locator('[data-line]').first().locator('select')).toHaveValue('6');
  });

  test('remove takes one line out (and stays out after a reload); the last one leaves the empty message', async ({ page }) => {
    await seedCart(page, [{ sku: PRIZE_PKG }, { sku: PRIZE_CHOREO }]);
    await page.goto('/cart/');
    await page.getByRole('button', { name: /^Remove The Prize - Musical Package/ }).click();
    await expect(page.locator('[data-line]')).toHaveCount(1);
    await expect(page.locator('[data-zone="total"]')).toHaveText(`$${CHOREO_PRICE} AUD`);
    await expect(count(page)).toHaveText('(1)');
    expect(await storedCart(page)).toEqual({ items: [{ sku: PRIZE_CHOREO }] });
    await page.reload();
    await expect(page.locator('[data-line]')).toHaveCount(1);
    await page.getByRole('button', { name: /^Remove The Prize - Choreography/ }).click();
    await expect(page.locator('[data-zone="empty"]')).toBeVisible();
    await expect(count(page)).toBeHidden();
    expect(await storedCart(page)).toEqual({ items: [] });
  });

  test('a perusal script with its musical\'s package is flagged with the Worker\'s wording and the checkout link is held back until it is removed', async ({ page }) => {
    await seedCart(page, [{ sku: 'the-talent-show-musical-package' }, { sku: PERUSAL, musical: 'the-talent-show' }]);
    await page.goto('/cart/');
    await expect(page.locator('[data-line]').nth(1).locator('[data-f="error"]')).toContainText('The perusal script for The Talent Show is not needed');
    await expect(page.locator('[data-zone="checkout-link"]')).toHaveAttribute('aria-disabled', 'true');
    await page.getByRole('button', { name: /^Remove Perusal Scripts/ }).click();
    await expect(page.locator('[data-zone="checkout-link"]')).toHaveAttribute('href', '/checkout/');
  });

  test('a stored cart that is damaged or holds a product that no longer exists does not break the page', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => localStorage.setItem('epmusic-cart', '{"items":[{"sku":"gone","price":1},{"sku":"the-prize-choreography-video"}'));
    await page.goto('/cart/');
    await expect(page.locator('[data-zone="empty"]')).toBeVisible();
    await page.addInitScript(() => localStorage.setItem('epmusic-cart', '{"items":[{"sku":"gone"}]}'));
    await page.goto('/cart/');
    await expect(page.locator('[data-line] [data-f="error"]')).toHaveText('That product is not available.');
    await expect(page.locator('[data-zone="checkout-link"]')).toHaveAttribute('aria-disabled', 'true');
    expect(errors).toEqual([]);
  });

  test('no accessibility violations (with a line error showing) and nothing scrolls sideways', async ({ page }) => {
    await seedCart(page, [{ sku: 'the-talent-show-musical-package', performances: 3 }, { sku: PERUSAL, musical: 'the-talent-show' }, { sku: PRIZE_CHOREO }]);
    await page.goto('/cart/');
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations, JSON.stringify(results.violations.map((v) => [v.id, v.nodes.length]))).toEqual([]);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test('the whole flow: musical page, buy page, cart, checkout, a card payment request with the cart', async ({ page }) => {
  const seen: string[] = [];
  await page.route('**/api/checkout', (r) => { seen.push(r.request().postData() ?? ''); return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ url: '/thank-you/' }) }); });
  await page.goto('/whenigrowup/');
  await page.locator('.show-hero a[data-buy-link]').click();
  await expect(page).toHaveURL(/\/shopprimaryschoolmusicals\/#when-i-grow-up-complete-musical-pack$/);
  const pkg = page.locator('[data-sku="when-i-grow-up-complete-musical-pack"]');
  await pkg.locator('select[name="performances"]').selectOption('3');
  await pkg.getByRole('button', { name: /^Add to cart/ }).click();
  await pkg.getByRole('link', { name: 'View your cart' }).click();
  await expect(page).toHaveURL(/\/cart\/$/);
  await page.getByRole('link', { name: 'Continue to checkout' }).click();
  await page.locator('input[name="school"]').fill('St Test');
  await page.locator('input[name="contactName"]').fill('Pat');
  await page.locator('input[name="email"]').fill('pat@school.example');
  await page.locator('select[name="state"]').selectOption('nsw');
  await page.locator('select[name="howHeard"]').selectOption('email');
  await page.getByRole('button', { name: 'Pay by card' }).click();
  await expect.poll(() => seen.length).toBe(1);
  expect(JSON.parse(seen[0]).items).toEqual([{ sku: 'when-i-grow-up-complete-musical-pack', performances: 3 }]);
  await page.waitForURL('**/thank-you/**');
  // The order is paid: the cart is emptied.
  await expect.poll(() => storedCart(page)).toEqual(null);
});
