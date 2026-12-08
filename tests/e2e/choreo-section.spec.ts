// Issue #58: the choreography video section on each musical page: title, "(optional extra)" as a subheading, the price
// under it, Elisa's wording, and the Buy video button under the text (not off to the side).
import { test, expect } from '@playwright/test';

const WITH = [
  ['whenigrowup', 'instructional and performance videos'],
  ['itsajungleoutthere', 'instructional and performance videos'],
  ['the-talent-show', 'instructional and performance videos'],
  ['the-prize', 'instructional videos'],
] as const;

for (const [slug, phrase] of WITH) {
  test(`/${slug}: choreography section has the subheading, price under the title and the button under the text`, async ({ page }) => {
    await page.goto(`/${slug}`);
    const sec = page.locator('.show-choreo');
    await expect(sec.locator('h2')).toContainText('choreography videos');
    await expect(sec.locator('.show-choreo__sub')).toHaveText('(optional extra)');
    await expect(sec.locator('[data-zone="choreo-section-price"]')).toHaveText('$100 AUD');
    const text = (await sec.locator('.show-choreo__text').innerText()).replace(/\s+/g, ' ');
    const lower = text.toLowerCase();
    expect(lower).toContain(`in these ${phrase}`);
    if (slug === 'the-prize') expect(lower).not.toContain('performance videos');
    expect(text).toContain('The videos are free for schools that purchase choreography workshops.');
    expect(text).not.toContain('The cost of the videos');
    const h = (await sec.locator('h2').boundingBox())!;
    const price = (await sec.locator('[data-zone="choreo-section-price"]').boundingBox())!;
    const body = (await sec.locator('.show-choreo__text > p').last().boundingBox())!;
    const buy = (await sec.locator('.show-choreo__buy').boundingBox())!;
    expect(price.y).toBeGreaterThanOrEqual(h.y + h.height - 1);
    expect(buy.y).toBeGreaterThanOrEqual(body.y + body.height - 1);
  });
}

test('/christmasmusical has no choreography section', async ({ page }) => {
  await page.goto('/christmasmusical');
  await expect(page.locator('.show-choreo')).toHaveCount(0);
});
