import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('phone and email are visible in the first viewport', async ({ page }) => {
  await page.goto('/');
  const strip = page.locator('[data-component="utility-strip"]');
  const phone = strip.locator('a[href^="tel:"]');
  const email = strip.locator('a[href^="mailto:"]');
  await expect(phone).toBeVisible();
  await expect(email).toBeVisible();
  const vh = page.viewportSize()!.height;
  for (const el of [phone, email]) {
    const box = (await el.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(vh);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
});

test('nav toggle works with mouse and keyboard, Escape closes', async ({ page, isMobile }) => {
  await page.goto('/');
  const toggle = page.locator('.site-header__toggle');
  const nav = page.locator('#site-nav');
  if (!isMobile && (page.viewportSize()?.width ?? 0) >= 768) {
    await expect(toggle).toBeHidden();
    await expect(nav).toBeVisible();
    return;
  }
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(nav).toBeHidden();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(nav).toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(nav).toBeHidden();
  // keyboard
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(nav.locator('a').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(nav).toBeHidden();
  await expect(toggle).toBeFocused();
});

test('no horizontal scroll at 360px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('footer nav links resolve and sections exist', async ({ page, request }) => {
  await page.goto('/');
  const links = page.locator('[data-component="site-footer"] [data-zone="nav"] a');
  expect(await links.count()).toBeGreaterThan(0);
  const form = page.locator('[data-component="site-footer"] form[data-zone="mailing-list"]');
  await expect(form).toHaveCount(1);
  for (const href of await links.evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).getAttribute('href')!))) {
    expect(href).toMatch(/^\//);
    // Pages are built by later tasks; the link must be well-formed and the server must answer.
    const res = await request.get(href);
    expect(res.status(), href).toBeLessThan(500);
  }
});

test('no console errors and no axe violations', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/');
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  expect(errors).toEqual([]);
});
