// Client request 2026-12-04: the choreography pill and Add to cart sit under the package buy box on the musical pages
// (not on the listing cards). The price comes from the choreography product; The Christmas Story has none.
import { test, expect } from '@playwright/test';
import { storedCart } from './support/cart';

const WITH = [
  ['whenigrowup', 'when-i-grow-up-choreography-video', 'tutorial and performance videos'],
  ['itsajungleoutthere', 'it-s-a-jungle-out-there-choreography-video', 'tutorial and performance videos'],
  ['the-talent-show', 'the-talent-show-choreography-videos', 'tutorial and performance videos'],
  ['the-prize', 'the-prize-choreography-video', 'tutorial videos only'],
] as const;

for (const [slug, sku, note] of WITH) {
  test(`/${slug}: Choreography pill with its explanation beside it, under the buy box, and Add to cart`, async ({ page }) => {
    await page.goto(`/${slug}`);
    const addon = page.locator('[data-component="choreo-addon"]');
    await expect(addon).toHaveCount(1);
    await expect(addon.locator('.show-addon__pill')).toHaveText('Choreography');
    await expect(addon.locator('.show-addon__text')).toHaveText(`Optional extra: Choreography Videos. $100 AUD ${note}`);
    // it sits under the package buy box
    const buy = (await page.locator('.show-hero [data-component="buy-panel"]').boundingBox())!;
    const box = (await addon.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(buy.y + buy.height - 1);
    await addon.getByRole('button', { name: /^Add to cart/ }).click();
    await expect(addon.locator('[data-feedback]')).toContainText('Added to your cart.');
    expect(await storedCart(page)).toEqual({ items: [{ sku }] });
    await addon.getByRole('button', { name: /^Add to cart/ }).click();
    await expect(addon.locator('[data-feedback]')).toContainText('already in your cart');
  });
}

test('/christmasmusical has no choreography add-on; the listing cards carry no choreography pill', async ({ page }) => {
  await page.goto('/christmasmusical');
  await expect(page.locator('[data-component="choreo-addon"]')).toHaveCount(0);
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
