// A-26 (was C-17): the single purchase form page (/checkout/). The questions are asked once for the whole cart; the page
// posts the cart as `items` (deliverables/H-cart-api.md). The checkout and invoice endpoints are intercepted: no real service is called.
import { test, expect, type Locator, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { fillBuyForm } from './support/buy-form';
import { PERUSAL, PRIZE_CHOREO, PRIZE_PKG, seedCart, storedCart, type Line } from './support/cart';

const CHECKOUT = '/checkout/';
const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const form = (page: Page) => page.locator('[data-component="checkout-form"] form');
const FULL: Line[] = [{ sku: PRIZE_PKG, performances: 3 }, { sku: PRIZE_CHOREO }, { sku: PERUSAL, musical: 'whenigrowup' }];

test.beforeEach(async ({ page }) => {
  await page.route('https://i.ytimg.com/**', (r) => r.fulfill({ status: 200, contentType: 'image/gif', body: PIXEL }));
  await page.route('https://challenges.cloudflare.com/**', (r) => r.abort());
});

async function capture(page: Page, url = '**/api/checkout', reply: { status: number; body: unknown } = { status: 200, body: { url: '/thank-you/' } }) {
  const seen: { body: string; headers: Record<string, string> }[] = [];
  await page.route(url, (route) => {
    seen.push({ body: route.request().postData() ?? '', headers: route.request().headers() });
    return route.fulfill({ status: reply.status, contentType: 'application/json', body: JSON.stringify(reply.body) });
  });
  return seen;
}

const names = (f: Locator) => f.locator('input:not([type="hidden"]), select').evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetParent !== null).map((e) => (e as HTMLInputElement).name));

test('an empty cart shows the empty message and a way back, and no form', async ({ page }) => {
  await page.goto(CHECKOUT);
  await expect(page.locator('[data-component="checkout-form"] [data-zone="empty"]')).toContainText('Your cart is empty.');
  await expect(page.locator('[data-component="checkout-form"] [data-zone="empty"] a')).toHaveAttribute('href', '/shopprimaryschoolmusicals/');
  await expect(form(page)).toBeHidden();
});

test('one h1, an order summary with the lines and the total, and the questions in the client\'s order, each with a label', async ({ page }) => {
  await seedCart(page, FULL);
  await page.goto(CHECKOUT);
  await expect(page.locator('h1')).toHaveCount(1);
  const lines = page.locator('[data-component="checkout-form"] [data-line]');
  await expect(lines).toHaveCount(3);
  await expect(lines.nth(0)).toContainText('The Prize - Musical Package');
  await expect(lines.nth(0)).toContainText('3');
  await expect(lines.nth(0).locator('[data-f="amount"]')).toHaveText('$285 AUD');
  await expect(lines.nth(2)).toContainText('When I Grow Up');
  await expect(page.locator('[data-zone="total"]')).toHaveText('$435 AUD');
  const f = form(page);
  expect(await names(f)).toEqual(['school', 'contactName', 'email', 'state', 'howHeard', 'performanceDates', 'performanceVenue']);
  for (const [name, label] of [
    ['school', 'School or organisation name'], ['contactName', 'Contact person'], ['email', 'Email address for the contact person'],
    ['state', 'State or territory'], ['howHeard', 'How did you hear about us?'], ['performanceDates', 'Date or dates of the performances'], ['performanceVenue', 'Venue of the performances'],
  ]) {
    await expect(f.getByLabel(label, { exact: true })).toHaveAttribute('name', name);
  }
  await expect(f.locator('#checkout-dates-help')).toHaveText('If known');
  await expect(f.locator('#checkout-email-help')).toContainText('licence and download links');
  expect(await f.locator('select[name="howHeard"] option').allTextContents()).toEqual([
    '', 'Google search', 'Facebook or Instagram', 'Another school or teacher', 'An email from EPmusic', 'Other',
  ]);
  await expect(f.locator('input[name="school"]')).toHaveAttribute('maxlength', '120');
  await expect(f.locator('input[name="performanceDates"]')).toHaveAttribute('maxlength', '200');
  await expect(f.getByRole('button', { name: 'Pay by card' })).toBeVisible();
  await expect(f.getByRole('button', { name: 'Request an invoice' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Change your cart' })).toHaveAttribute('href', '/cart/');
});

test('without a package in the cart the dates and venue are not asked', async ({ page }) => {
  await seedCart(page, [{ sku: PRIZE_CHOREO }]);
  await page.goto(CHECKOUT);
  expect(await names(form(page))).toEqual(['school', 'contactName', 'email', 'state', 'howHeard']);
});

test('the page is noindex and out of the sitemap', async ({ page, request }) => {
  await page.goto(CHECKOUT);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
  await expect(page).toHaveTitle('Checkout | EPmusic');
  const index = await (await request.get('/sitemap-index.xml')).text();
  const maps = [...index.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]!).pathname);
  for (const m of maps) {
    const xml = await (await request.get(m)).text();
    expect(xml).not.toContain('/checkout');
    expect(xml).not.toContain('/cart');
  }
});

test('required fields block the submit with messages tied to the fields; the first wrong field is focused', async ({ page }) => {
  await seedCart(page, FULL);
  const seen = await capture(page);
  await page.goto(CHECKOUT);
  const f = form(page);
  await f.getByRole('button', { name: 'Pay by card' }).click();
  expect(seen).toHaveLength(0);
  const expected: Record<string, string> = {
    school: 'Please enter the school or organisation name.', contactName: 'Please enter the name of the contact person.',
    email: 'Please enter an email address.', state: 'Please choose the state or territory.', howHeard: 'Please choose how you heard about us.',
  };
  for (const [name, message] of Object.entries(expected)) {
    const input = f.locator(`[name="${name}"]`);
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    const ids = (await input.getAttribute('aria-describedby'))!.split(' ');
    const texts = await Promise.all(ids.map((id) => page.locator(`#${id}`).textContent()));
    expect(texts).toContain(message);
    await expect(f.locator(`[data-error-for="${name}"]`)).toHaveText(message);
  }
  await expect(f.locator('[name="school"]')).toBeFocused();
  for (const name of ['performanceDates', 'performanceVenue']) await expect(f.locator(`[name="${name}"]`)).not.toHaveAttribute('aria-invalid', 'true');
  await f.locator('[name="school"]').fill('St Test');
  await expect(f.locator('[data-error-for="school"]')).toBeEmpty();
  await expect(f.locator('[name="email"]')).toHaveAttribute('aria-invalid', 'true');
});

test('a wrong email address gets its own message; fixing every field lets the form post', async ({ page }) => {
  await seedCart(page, FULL);
  const seen = await capture(page);
  await page.goto(CHECKOUT);
  const f = form(page);
  await fillBuyForm(f, { email: 'not-an-email' });
  await f.getByRole('button', { name: 'Pay by card' }).click();
  expect(seen).toHaveLength(0);
  await expect(f.locator('[data-error-for="email"]')).toHaveText('Please enter a valid email address.');
  await expect(f.locator('[name="email"]')).toBeFocused();
  await f.locator('[name="email"]').fill('pat@school.example');
  await f.getByRole('button', { name: 'Pay by card' }).click();
  await expect.poll(() => seen.length).toBe(1);
});

test('"Other" reveals a required text box (up to 120 characters); any other option hides it again', async ({ page }) => {
  await seedCart(page, FULL);
  const seen = await capture(page);
  await page.goto(CHECKOUT);
  const f = form(page);
  const box = f.locator('input[name="howHeardOther"]');
  const how = f.locator('select[name="howHeard"]');
  await expect(box).toBeHidden();
  await how.selectOption('other');
  await expect(box).toBeVisible();
  await expect(box).toHaveAttribute('maxlength', '120');
  await fillBuyForm(f, { howHeard: 'other' });
  await f.getByRole('button', { name: 'Pay by card' }).click();
  expect(seen).toHaveLength(0);
  await expect(f.locator('[data-error-for="howHeardOther"]')).toHaveText('Please tell us how you heard about us.');
  await box.fill('A friend at a conference');
  await how.selectOption('google');
  await expect(box).toBeHidden();
  await how.selectOption('other');
  await expect(box).toHaveValue('');
  await box.fill('A friend at a conference');
  await f.getByRole('button', { name: 'Pay by card' }).click();
  await expect.poll(() => seen.length).toBe(1);
  expect(JSON.parse(seen[0].body).howHeardOther).toBe('A friend at a conference');
});

test('the card request posts the cart as items, once, with every answer, asks for JSON and goes to the returned address', async ({ page }) => {
  await seedCart(page, FULL);
  const seen = await capture(page);
  await page.goto(CHECKOUT);
  const f = form(page);
  await fillBuyForm(f, {
    school: ' St Test Primary ', contactName: 'Pat Smith', email: 'pat@school.example', state: 'vic', howHeard: 'school',
    performanceDates: '12 and 13 June', performanceVenue: 'The school hall',
  });
  await f.getByRole('button', { name: 'Pay by card' }).click();
  await expect.poll(() => seen.length).toBe(1);
  expect(seen[0].headers['content-type']).toContain('application/json');
  expect(seen[0].headers.accept).toContain('application/json');
  expect(JSON.parse(seen[0].body)).toEqual({
    items: [{ sku: PRIZE_PKG, performances: 3 }, { sku: PRIZE_CHOREO }, { sku: PERUSAL, musical: 'whenigrowup' }],
    school: ' St Test Primary ', contactName: 'Pat Smith', email: 'pat@school.example', state: 'vic', howHeard: 'school',
    performanceDates: '12 and 13 June', performanceVenue: 'The school hall',
  });
  expect(seen[0].body).not.toMatch(/price|amount|name":"The/i);
  await page.waitForURL('**/thank-you/**');
});

test('a cart without a package posts no dates or venue, and no sku field', async ({ page }) => {
  await seedCart(page, [{ sku: PRIZE_CHOREO }]);
  const seen = await capture(page);
  await page.goto(CHECKOUT);
  const f = form(page);
  await fillBuyForm(f);
  await f.getByRole('button', { name: 'Pay by card' }).click();
  await expect.poll(() => seen.length).toBe(1);
  expect(Object.keys(JSON.parse(seen[0].body)).sort()).toEqual(['contactName', 'email', 'howHeard', 'items', 'school', 'state']);
});

test('the Worker\'s messages show beside the field, on the cart line and for the whole cart; other failures show one plain message', async ({ page }) => {
  await seedCart(page, FULL);
  await capture(page, '**/api/checkout', {
    status: 400,
    body: {
      error: 'x', codes: {},
      errors: { email: 'Please enter a valid email address.', 'items.1': 'That product is not available.', 'items.0.performances': 'Performances cannot be more than 6.', items: 'Your cart can hold up to 8 items.' },
    },
  });
  await page.goto(CHECKOUT);
  const f = form(page);
  await fillBuyForm(f);
  await f.getByRole('button', { name: 'Pay by card' }).click();
  await expect(f.locator('[data-error-for="email"]')).toHaveText('Please enter a valid email address.');
  await expect(f.locator('[name="email"]')).toBeFocused();
  const lines = page.locator('[data-component="checkout-form"] [data-line]');
  await expect(lines.nth(1).locator('[data-f="error"]')).toHaveText('That product is not available.');
  await expect(lines.nth(0).locator('[data-f="error"]')).toHaveText('Performances cannot be more than 6.');
  await expect(f.locator('[data-zone="form-error"]')).toHaveText('Your cart can hold up to 8 items.');
  await expect(f.getByRole('button', { name: 'Pay by card' })).toBeEnabled();

  await page.unroute('**/api/checkout');
  await page.route('**/api/checkout', (r) => r.fulfill({ status: 500, contentType: 'text/plain', body: 'Checkout is not available right now.' }));
  await f.getByRole('button', { name: 'Pay by card' }).click();
  await expect(f.locator('[data-zone="form-error"]')).toHaveText('Sorry, we could not start checkout. Please check the form and try again.');
  await expect(f.getByRole('button', { name: 'Pay by card' })).toBeEnabled();
});

test('a cart the Worker would refuse is stopped on the page with the line\'s message and nothing is posted', async ({ page }) => {
  await seedCart(page, [{ sku: 'the-talent-show-musical-package' }, { sku: PERUSAL, musical: 'the-talent-show' }]);
  const seen = await capture(page);
  await page.goto(CHECKOUT);
  const f = form(page);
  await fillBuyForm(f);
  await f.getByRole('button', { name: 'Pay by card' }).click();
  expect(seen).toHaveLength(0);
  await expect(page.locator('[data-line] [data-f="error"]').nth(1)).toContainText('The perusal script for The Talent Show is not needed');
});

test('the invoice button posts the same cart and answers to /api/invoice-request, then empties the cart and shows the sent page', async ({ page }) => {
  await seedCart(page, FULL);
  const card = await capture(page);
  const seen = await capture(page, '**/api/invoice-request', { status: 200, body: { ok: true } });
  await page.goto(CHECKOUT);
  const f = form(page);
  await fillBuyForm(f, { performanceDates: '1 May' });
  await f.getByRole('button', { name: 'Request an invoice' }).click();
  await expect.poll(() => seen.length).toBe(1);
  expect(card).toHaveLength(0);
  expect(seen[0].headers['content-type']).toContain('application/json');
  const body = JSON.parse(seen[0].body);
  expect(body.items).toEqual([{ sku: PRIZE_PKG, performances: 3 }, { sku: PRIZE_CHOREO }, { sku: PERUSAL, musical: 'whenigrowup' }]);
  expect(body).toMatchObject({ school: 'Test Primary School', contactName: 'Pat Smith', email: 'pat@school.example', state: 'vic', howHeard: 'google', performanceDates: '1 May' });
  expect(body).toHaveProperty('cf-turnstile-response');
  await page.waitForURL('**/request-invoice/?sent=1');
  expect(await storedCart(page)).toBeNull();
  await expect(page.locator('[data-zone="success"]')).toBeVisible();
});

test('the invoice request shows the Worker\'s plain message when the check fails', async ({ page }) => {
  await seedCart(page, FULL);
  await page.route('**/api/invoice-request', (r) => r.fulfill({ status: 400, contentType: 'text/plain', body: 'Verification failed. Please try again.' }));
  await page.goto(CHECKOUT);
  const f = form(page);
  await fillBuyForm(f);
  await f.getByRole('button', { name: 'Request an invoice' }).click();
  await expect(f.locator('[data-zone="form-error"]')).toHaveText('Verification failed. Please try again.');
  expect(await storedCart(page)).not.toBeNull();
});

test('focus is visible on every control and nothing scrolls sideways at 390 px', async ({ page }) => {
  await seedCart(page, FULL);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(CHECKOUT);
  const f = form(page);
  const controls = f.locator('input:not([type="hidden"]), select, button[type="submit"]');
  await f.locator('select[name="howHeard"]').selectOption('other');
  const n = await controls.count();
  for (let i = 0; i < n; i++) {
    const c = controls.nth(i);
    await c.focus();
    const outline = await c.evaluate((el) => { const s = getComputedStyle(el); return { w: parseFloat(s.outlineWidth), style: s.outlineStyle }; });
    expect(outline.style, await c.getAttribute('name') ?? 'button').not.toBe('none');
    expect(outline.w).toBeGreaterThan(0);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  for (let i = 0; i < n; i++) {
    const b = await controls.nth(i).boundingBox();
    if (b) expect(b.x + b.width).toBeLessThanOrEqual(390);
  }
});

test('the page, with its error messages showing, has no accessibility violations', async ({ page }) => {
  await seedCart(page, FULL);
  await page.goto(CHECKOUT);
  const f = form(page);
  await f.locator('select[name="howHeard"]').selectOption('other');
  await f.getByRole('button', { name: 'Pay by card' }).click();
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations, JSON.stringify(results.violations.map((v) => [v.id, v.nodes.length]))).toEqual([]);
});

test('phone and email are on the page and the cart link is in the header', async ({ page }) => {
  await page.goto(CHECKOUT);
  await expect(page.locator('header a[href^="tel:"]')).toBeVisible();
  await expect(page.locator('header a[href^="mailto:"]')).toBeVisible();
  await expect(page.locator('header a[data-cart-link]')).toHaveAttribute('href', '/cart/');
});
