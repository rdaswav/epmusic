// Client requests 2026-12-04 and 2026-12-07 (issue #45): the Choreography pill sits directly under the Cost pill with its
// text beside it ("$100 AUD. Choreography Tutorial ... Videos (optional extra)"); there is no Add to cart box under the buy
// panel. The price comes from the choreography product; The Christmas Story has none.
import { test, expect } from '@playwright/test';

const WITH = [
  ['whenigrowup', 'Choreography Tutorial and Performance Videos (optional extra)'],
  ['itsajungleoutthere', 'Choreography Tutorial and Performance Videos (optional extra)'],
  ['the-talent-show', 'Choreography Tutorial and Performance Videos (optional extra)'],
  ['the-prize', 'Choreography Tutorial Videos (optional extra)'],
] as const;

for (const [slug, note] of WITH) {
  test(`/${slug}: Choreography pill under the Cost pill with the price and wording beside it, no Add to cart`, async ({ page }) => {
    await page.goto(`/${slug}`);
    const row = page.locator('[data-zone="choreo-row"]');
    await expect(row).toHaveCount(1);
    await expect(row.locator('.show-addon__pill')).toHaveText('Choreography');
    await expect(row.locator('.show-addon__text')).toHaveText(`$100 AUD. ${note}`);
    const cost = (await page.locator('[data-fact="cost"]').boundingBox())!;
    const pill = (await row.boundingBox())!;
    expect(pill.y).toBeGreaterThanOrEqual(cost.y + cost.height - 1);
    const buy = (await page.locator('.show-hero [data-component="buy-panel"]').boundingBox())!;
    expect(pill.y + pill.height).toBeLessThanOrEqual(buy.y + 1);
    await expect(page.locator('[data-component="choreo-addon"]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Add to cart/ })).toHaveCount(0);
  });
}

for (const slug of ['whenigrowup', 'itsajungleoutthere', 'the-talent-show', 'the-prize', 'christmasmusical']) {
  test(`/${slug}: the cost line says AUD after the price`, async ({ page }) => {
    await page.goto(`/${slug}`);
    await expect(page.locator('[data-fact="cost"] .facts__value')).toHaveText(/^\$\d+ AUD/);
  });
}

test('/christmasmusical has no choreography pill; the listing cards carry no choreography pill', async ({ page }) => {
  await page.goto('/christmasmusical');
  await expect(page.locator('[data-zone="choreo-row"]')).toHaveCount(0);
  await page.goto('/musicals');
  await expect(page.locator('[data-zone="choreo-pill"]')).toHaveCount(0);
  await page.goto('/');
  await expect(page.locator('[data-zone="choreo-pill"]')).toHaveCount(0);
});

// Issue #51: a Buy musical button in the cost breakdown, going to the same place as the buy box.
for (const slug of ['whenigrowup', 'itsajungleoutthere', 'the-talent-show', 'the-prize', 'christmasmusical']) {
  test(`/${slug}: the cost breakdown has a Buy musical button that matches the buy box`, async ({ page }) => {
    await page.goto(`/${slug}`);
    const inCost = page.locator('.show-cost [data-zone="cost-buy"]');
    await expect(inCost).toHaveCount(1);
    await expect(inCost).toHaveText('Buy musical');
    const top = await page.locator('.show-hero [data-component="buy-panel"] a.btn').first().getAttribute('href');
    expect(await inCost.getAttribute('href')).toBe(top);
  });
}

// Issue #49: no one-line hook under the title; the synopsis is the first text.
for (const slug of ['whenigrowup', 'itsajungleoutthere', 'the-talent-show', 'the-prize', 'christmasmusical']) {
  test(`/${slug}: no one-line hook under the title`, async ({ page }) => {
    await page.goto(`/${slug}`);
    await expect(page.locator('.show-hero__tagline')).toHaveCount(0);
  });
}

// Issue #50: no "Includes everything you need..." line above the buy box.
for (const slug of ['whenigrowup', 'itsajungleoutthere', 'the-talent-show', 'the-prize', 'christmasmusical']) {
  test(`/${slug}: no "Includes everything you need" line above the buy box`, async ({ page }) => {
    await page.goto(`/${slug}`);
    await expect(page.locator('.show-hero__lead')).toHaveCount(0);
    await expect(page.getByText('Includes everything you need to rehearse and perform the show')).toHaveCount(0);
  });
}
