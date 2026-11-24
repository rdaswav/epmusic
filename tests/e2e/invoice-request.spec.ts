import { test, expect } from '@playwright/test';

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
  await expect(form.locator('input[name="payment"]')).toHaveCount(2);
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

test('BuyPanel links to the form with its sku', async ({ page }) => {
  await page.goto('/product-page/the-prize-complete-musical-package/');
  const panel = page.locator('[data-component="buy-panel"]');
  const sku = await panel.getAttribute('data-sku');
  await expect(panel.locator('.buy__invoice-link')).toHaveAttribute('href', `/request-invoice?sku=${sku}`);
});
