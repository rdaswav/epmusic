// Issue #61: the choreography video descriptions say "instructional and performance videos" (The Prize: "instructional videos").
import { test, expect } from '@playwright/test';

const PAGES = [
  ['when-i-grow-up-choreography-video', 'instructional and performance videos'],
  ['it-s-a-jungle-out-there-choreography-video', 'instructional and performance videos'],
  ['the-talent-show-choreography-videos', 'instructional and performance videos'],
  ['the-prize-choreography-video', 'instructional videos'],
] as const;

for (const [sku, phrase] of PAGES) {
  test(`/product-page/${sku}: description says "${phrase}"`, async ({ page }) => {
    await page.goto(`/product-page/${sku}`);
    const text = (await page.locator('main').innerText()).replace(/\s+/g, ' ').toLowerCase();
    expect(text).toContain(`in these ${phrase}`);
    if (sku.startsWith('the-prize')) expect(text).not.toContain('performance videos');
  });
}
