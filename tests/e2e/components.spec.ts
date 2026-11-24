import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';

const URL = '/dev/components';
const settings = JSON.parse(readFileSync('content/settings/settings.json', 'utf8'));

test('every musical card shows a price and the data attributes', async ({ page }) => {
  await page.goto(URL);
  const cards = page.locator('[data-component="musical-card"]');
  expect(await cards.count()).toBeGreaterThanOrEqual(5);
  for (const card of await cards.all()) {
    await expect(card.locator('[data-zone="price"]')).toHaveText(/\$\d/);
    for (const a of ['data-roles', 'data-minutes', 'data-season']) {
      await expect(card).toHaveAttribute(a, /.+/);
    }
    await expect(card.locator('a[href^="/"]').first()).toBeVisible();
  }
});

test('buy form posts sku and performances; selector range matches settings', async ({ page }) => {
  await page.goto(URL);
  const form = page.locator('[data-component="buy-panel"] form');
  await expect(form).toHaveAttribute('action', '/api/checkout');
  await expect(form).toHaveAttribute('method', /post/i);
  await expect(form.locator('input[name="sku"]')).toHaveAttribute('value', /.+/);
  const values = await form.locator('select[name="performances"] option').evaluateAll((os) => os.map((o) => Number((o as HTMLOptionElement).value)));
  const { includedPerformances: inc, maxPerformances: max } = settings.licence;
  expect(values[0]).toBe(inc);
  expect(values.at(-1)).toBe(max);
  expect(values).toHaveLength(max - inc + 1);
  await expect(form.locator('select[name="performances"]')).toHaveValue(String(inc));
  await expect(page.locator('[data-zone="extra-price"]')).toContainText('$35');

  let body = '';
  await page.route('**/api/checkout', (route) => {
    body = route.request().postData() ?? '';
    return route.fulfill({ status: 200, body: 'ok' });
  });
  await form.locator('select[name="performances"]').selectOption(String(inc + 1));
  await form.locator('button[type="submit"]').click();
  await expect.poll(() => body).toContain('sku=');
  expect(body).toContain(`performances=${inc + 1}`);
});

test('sticky CTA shows on phones and is hidden on desktop', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(URL);
  const cta = page.locator('[data-component="sticky-cta"]');
  await expect(cta).toBeVisible();
  const box = (await cta.locator('a').boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(cta).toBeHidden();
});

test('founder is in the first viewport at 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(URL);
  const f = page.locator('[data-variant="inline"]');
  const box = (await f.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(800);
  await expect(f.locator('img')).toBeVisible();
});

test('no horizontal scroll at 360px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(URL);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('noindex and no axe violations', async ({ page }) => {
  await page.goto(URL);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
});
