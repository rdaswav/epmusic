// A-25: client feedback round 2, quick fixes. The second Port Melbourne photo, Elisa's circle photo (focal point
// and zoom), the workshop presenters linked to Our team, and the home gallery captions.
import { test, expect } from '@playwright/test';

const GALLERY_CAPTIONS = [
  "King Raja - It's a Jungle Out There",
  'Fred - When I Grow Up',
  'Constable Tiny - When I Grow Up',
  "Jai - It's a Jungle Out There",
  'Rachel - When I Grow Up',
  'Ashley - When I Grow Up',
  'Sheldon - When I Grow Up',
];

test.describe('workshop presenters link to Our team', () => {
  test('each presenter is one link to /ourteam/, named from the team document', async ({ page }) => {
    await page.goto('/workshops');
    const cards = page.locator('[data-component="workshop-presenter"]');
    await expect(cards).toHaveCount(3);
    const links = page.locator('[data-component="workshop-presenter"] a.presenter__link');
    await expect(links).toHaveCount(3);
    for (let i = 0; i < 3; i++) {
      await expect(links.nth(i)).toHaveAttribute('href', '/ourteam/');
    }
    // The name is the name and workshop role from the team documents (the same words as on the card).
    await expect(links.nth(0)).toHaveAccessibleName('Elisa Directing and Choreography Workshops');
    await expect(links.nth(1)).toHaveAccessibleName('Annabelle Choreography workshops');
    await expect(links.nth(2)).toHaveAccessibleName('Laura Choreography Workshops');
  });

  test('the photo and the name are inside the link, and there is no nested link', async ({ page }) => {
    await page.goto('/workshops');
    const link = page.locator('a.presenter__link').first();
    await expect(link.locator('.presenter__photo')).toBeVisible();
    await expect(link.locator('.presenter__name')).toHaveText('Elisa');
    expect(await page.locator('a.presenter__link a').count()).toBe(0);
  });

  test('clicking a presenter opens Our team', async ({ page }) => {
    await page.goto('/workshops');
    await page.locator('a.presenter__link').nth(1).click();
    await expect(page).toHaveURL(/\/ourteam\/?$/);
    await expect(page.locator('h1')).toHaveCount(1);
  });

  test('the presenter link shows a visible focus ring when reached by keyboard', async ({ page }, info) => {
    test.skip(info.project.name === 'phone', 'keyboard focus on desktop');
    await page.goto('/workshops');
    const link = page.locator('a.presenter__link').first();
    await link.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(link).toBeFocused();
    const outline = await link.evaluate((el) => getComputedStyle(el).outlineStyle);
    const shadow = await link.evaluate((el) => getComputedStyle(el).boxShadow);
    expect(outline !== 'none' || shadow !== 'none').toBe(true);
  });

  test('the presenter photo stays a clipped circle', async ({ page }) => {
    await page.goto('/workshops');
    const circle = page.locator('.presenter__circle').first();
    const box = (await circle.boundingBox())!;
    expect(Math.abs(box.width - box.height)).toBeLessThanOrEqual(1);
    const radius = await circle.evaluate((el) => getComputedStyle(el).borderTopLeftRadius);
    expect(radius).not.toBe('0px');
    const overflow = await circle.evaluate((el) => getComputedStyle(el).overflow);
    expect(overflow).toBe('hidden');
  });
});

test.describe("Elisa's circle photo shows her face", () => {
  test('the home hero circle carries her focal point and zoom, and the zoom is applied', async ({ page }) => {
    await page.goto('/');
    const card = page.locator('[data-component="founder-card"]').first();
    const style = (await card.getAttribute('style')) ?? '';
    expect(style).toContain('--photo-position: 53% 30%');
    expect(style).toContain('--photo-zoom: 1.15');
    const transform = await card.locator('.founder__photo').evaluate((el) => getComputedStyle(el).transform);
    // A-25 retuned the zoom to 1.15; this assertion still expected the old 1.8.
    expect(transform).toMatch(/^matrix\(1\.15, 0, 0, 1\.15/);
  });

  test('the zoomed photo stays inside its circle', async ({ page }) => {
    await page.goto('/workshops');
    const circle = page.locator('.presenter__circle').first();
    const c = (await circle.boundingBox())!;
    const img = (await circle.locator('img').boundingBox())!;
    // The image is clipped to the circle, so the circle's own box is the visible area.
    expect(img.width).toBeGreaterThanOrEqual(c.width - 1);
    expect(img.height).toBeGreaterThanOrEqual(c.height - 1);
    const overflow = await circle.evaluate((el) => getComputedStyle(el).overflow);
    expect(overflow).toBe('hidden');
  });

  test('the other team circles are unchanged (no zoom set)', async ({ page }) => {
    await page.goto('/ourteam');
    const others = page.locator('[data-component="team-member"][data-variant="card"]');
    expect(await others.count()).toBeGreaterThanOrEqual(3);
    for (let i = 0; i < (await others.count()); i++) {
      const transform = await others.nth(i).locator('.others__photo').evaluate((el) => getComputedStyle(el).transform);
      expect(transform === 'none' || transform.startsWith('matrix(1, 0, 0, 1')).toBe(true);
    }
  });
});

test.describe('home gallery captions', () => {
  test('the seven captions read as the client typed them', async ({ page }) => {
    await page.goto('/');
    const captions = await page.locator('.home__gallery figcaption').allTextContents();
    expect(captions.map((c) => c.trim())).toEqual(GALLERY_CAPTIONS);
  });
});
