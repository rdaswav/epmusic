import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SKU = 'the-prize-complete-musical-package';

test('request-invoice renders the form with the product preselected', async ({ page }) => {
  await page.goto(`/request-invoice?sku=${SKU}`);
  await expect(page.locator('h1')).toHaveText(/\S/);
  const form = page.locator('[data-component="invoice-request"] form');
  await expect(form).toHaveAttribute('action', '/api/invoice-request');
  await expect(form).toHaveAttribute('method', /post/i);
  await expect(form.locator('select[name="sku"]')).toHaveValue(SKU);
  for (const name of ['school', 'contactName', 'email', 'message']) {
    await expect(form.locator(`[name="${name}"]`)).toBeVisible();
  }
  // C-19: bank transfer only, so there is no payment choice at all.
  await expect(form.locator('[name="payment"]')).toHaveCount(0);
  await expect(form.locator('input[type="radio"]')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText(/credit card|pay by card/i);
  await expect(form.locator('.cf-turnstile')).toHaveAttribute('data-sitekey', /.*/);
  // Packages show the performances field; the licence number is for the licence sku only.
  await expect(form.locator('[name="performances"]')).toBeVisible();
  await expect(form.locator('[name="licenceNumber"]')).toBeHidden();
});

test('the licence sku shows the licence number field', async ({ page }) => {
  await page.goto('/request-invoice?sku=additional-performing-rights-licence');
  const form = page.locator('[data-component="invoice-request"] form');
  await expect(form.locator('select[name="sku"]')).toHaveValue('additional-performing-rights-licence');
  await expect(form.locator('[name="licenceNumber"]')).toBeVisible();
});

test('?sent=1 shows the success message instead of the form', async ({ page }) => {
  await page.goto('/request-invoice?sent=1');
  await expect(page.locator('[data-zone="success"]')).toBeVisible();
  await expect(page.locator('[data-component="invoice-request"] form')).toBeHidden();
});

test('A-26: the licence product\'s panel links to the form with its sku (the other products are bought through the cart)', async ({ page }) => {
  await page.goto('/product-page/additional-performing-rights-licence/');
  const panel = page.locator('[data-component="buy-panel"]');
  const sku = await panel.getAttribute('data-sku');
  await expect(panel.locator('.buy__invoice-link')).toHaveAttribute('href', `/request-invoice?sku=${sku}`);
});

const isPhone = (info: { project: { name: string } }) => info.project.name === 'phone';
const size = (page: Page, info: { project: { name: string } }) =>
  page.setViewportSize(isPhone(info) ? { width: 390, height: 844 } : { width: 1280, height: 900 });

test("C-19 wording: Elisa's heading, the bank-transfer intro and the licence-number line", async ({ page }) => {
  await page.goto(`/request-invoice?sku=${SKU}`);
  await expect(page.locator('h1')).toHaveText("Request an invoice if you'd like to pay by bank transfer");
  await expect(page.locator('main')).toContainText('Tell us what you need and we will email you an invoice to pay by bank transfer.');
  await expect(page.locator('[data-zone="licence-note"]')).toHaveText('Want more performances after you have bought? Choose the additional licence and enter your licence number.');
  await expect(page).toHaveTitle(/^Request an invoice if you'd like to pay by bank/);
});

test('C-19: the licence note shows on every product; the licence-number field and the C-17 questions are still there', async ({ page }) => {
  await page.goto('/request-invoice?sku=additional-performing-rights-licence');
  const form = page.locator('[data-component="invoice-request"] form');
  await expect(form.locator('[data-zone="licence-note"]')).toBeVisible();
  await expect(form.locator('label[for="inv-licence"]')).toHaveText('Existing licence number (if you have one)');
  await expect(form.locator('[name="licenceNumber"]')).toBeVisible();
  await expect(form.locator('select[name="state"]')).toBeVisible();
  await expect(form.locator('select[name="howHeard"]')).toBeVisible();
});

test('C-19: the form posts without any payment field', async ({ page }) => {
  let posted = '';
  await page.route('**/api/invoice-request', (route) => {
    posted = route.request().postData() ?? '';
    return route.fulfill({ status: 303, headers: { location: '/request-invoice?sent=1' } });
  });
  await page.goto(`/request-invoice?sku=${SKU}`);
  const form = page.locator('[data-component="invoice-request"] form');
  await form.locator('[name="school"]').fill('Test Primary School');
  await form.locator('[name="contactName"]').fill('Pat Teacher');
  await form.locator('[name="email"]').fill('pat@school.example');
  await form.locator('[name="state"]').selectOption('vic');
  await form.locator('[name="howHeard"]').selectOption('google');
  await form.locator('button[type="submit"]').click();
  await expect.poll(() => posted).toContain('school=Test+Primary+School');
  expect(posted).not.toContain('payment=');
});

test('C-19: the licence panel says "Prefer to pay by bank transfer?" before the Request an invoice link', async ({ page }, info) => {
  await size(page, info);
  await page.goto('/product-page/additional-performing-rights-licence/');
  const line = page.locator('[data-component="buy-panel"] .buy__invoice');
  await expect(line).toHaveText('Prefer to pay by bank transfer? Request an invoice');
  await expect(line.locator('a')).toHaveText('Request an invoice');
  await expect(line.locator('a')).toHaveAttribute('href', '/request-invoice?sku=additional-performing-rights-licence');
  const order = await line.evaluate((el) => [...el.children].map((c) => c.className));
  expect(order).toEqual(['buy__invoice-note', 'buy__invoice-link']);
});

test('C-19: no accessibility violations on the invoice page and the buy pages', async ({ page }, info) => {
  await size(page, info);
  for (const path of [`/request-invoice?sku=${SKU}`, '/request-invoice?sku=additional-performing-rights-licence', '/product-page/the-prize-complete-musical-package/', '/shopprimaryschoolmusicals']) {
    await page.goto(path);
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations, `${path} ${JSON.stringify(results.violations.map((v) => [v.id, v.nodes.length]))}`).toEqual([]);
  }
});

test("C-19/A-26: the perusal rows on the buy list show the musical's own poster, the same size and uncropped like the other rows", async ({ page }, info) => {
  await size(page, info);
  await page.goto('/shopprimaryschoolmusicals');
  const rows = page.locator('[data-component="perusal-row"]');
  expect(await rows.count()).toBeGreaterThan(0);
  const slugs = await rows.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.musical));
  const sibling = page.locator('[data-component="product-card"] img.shop__image').first();
  const box = (e: Element) => [e.getBoundingClientRect().width, e.getBoundingClientRect().height];
  for (const slug of slugs) {
    const row = page.locator(`[data-component="perusal-row"][data-musical="${slug}"]`);
    const img = row.locator('img.shop__image');
    await expect(img, slug!).toHaveCount(1);
    const md = readFileSync(join('content/musicals', `${slug}.md`), 'utf8');
    const stem = /^poster:\s*"?([^"\n]+)"?/m.exec(md)![1].split('/').pop()!.replace(/\.[a-z]+$/i, '');
    const srcs = await row.locator('picture source, img').evaluateAll((els) => els.map((e) => e.getAttribute('srcset') ?? e.getAttribute('src') ?? ''));
    expect(srcs.join(' '), slug!).toContain(stem);
    expect(await img.evaluate((e) => getComputedStyle(e).objectFit)).not.toBe('cover');
    expect(await img.evaluate(box)).toEqual(await sibling.evaluate(box));
  }
});
