// Issue #60: the footer is the deep green (the same as the title band), so the black EPmusic wordmark stands out.
import { test, expect } from '@playwright/test';

for (const url of ['/', '/musicals', '/the-prize']) {
  test(`${url}: footer is the deep green and the wordmark is a different colour`, async ({ page }) => {
    await page.goto(url);
    const footer = page.locator('.site-footer');
    await expect(footer).toHaveCSS('background-color', 'rgb(15, 74, 73)');
    const mark = page.locator('.site-footer__wordmark');
    expect(await mark.evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe('rgb(15, 74, 73)');
  });
}
