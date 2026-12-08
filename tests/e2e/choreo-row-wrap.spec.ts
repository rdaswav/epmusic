// The choreography line sits beside its pill and wraps in its own column, like the fact rows above it (also on a phone).
import { test, expect } from '@playwright/test';

// A narrow phone, where the text used to drop under the pill (the 14rem minimum width did not fit beside it).
test.use({ viewport: { width: 360, height: 800 } });

for (const slug of ['itsajungleoutthere', 'the-prize', 'the-talent-show', 'whenigrowup']) {
  test(`/${slug}: the choreography text is beside the pill and wraps within its column`, async ({ page }) => {
    await page.goto(`/${slug}`);
    const row = page.locator('[data-zone="choreo-row"]');
    const pill = (await row.locator('.show-addon__pill').boundingBox())!;
    const text = (await row.locator('.show-addon__text').boundingBox())!;
    const cost = (await page.locator('[data-fact="cost"] .facts__value').boundingBox())!;
    // Beside the pill, not under it.
    expect(text.x).toBeGreaterThanOrEqual(pill.x + pill.width);
    expect(text.y).toBeLessThan(pill.y + pill.height + 4);
    // Same column as the fact values above.
    expect(Math.abs(text.x - cost.x)).toBeLessThan(2);
  });
}
