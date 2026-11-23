import { test, expect } from '@playwright/test';

test('home page renders', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const res = await page.goto('/');
  expect(res?.status()).toBe(200);
  await expect(page).toHaveTitle(/EPmusic/);
  expect(errors).toEqual([]);
});
