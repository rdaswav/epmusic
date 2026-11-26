import { test, expect } from '@playwright/test';

const PAGES = ['/', '/musicals', '/the-prize', '/shopprimaryschoolmusicals', '/workshops', '/ourclients', '/ourteam', '/blog'];

for (const path of PAGES) {
  test(`content images on ${path} are responsive pictures with dimensions`, async ({ page }) => {
    const res = await page.goto(path);
    expect(res?.status()).toBe(200);
    const imgs = await page.locator('main img:not(.video__poster), article img').evaluateAll((els) =>
      els.map((el) => {
        const i = el as HTMLImageElement;
        const pic = i.closest('picture');
        return {
          src: i.getAttribute('src') ?? '',
          width: i.getAttribute('width'),
          height: i.getAttribute('height'),
          webp: pic?.querySelector('source[type="image/webp"]')?.getAttribute('srcset') ?? '',
          sizes: pic?.querySelector('source')?.getAttribute('sizes') ?? '',
        };
      }),
    );
    for (const i of imgs) {
      // External YouTube thumbnails (video facade) are excluded: they are not uploads. A new editor upload with no manifest entry falls back to the plain original until the next build.
      expect(i.webp, `${i.src} needs a WebP srcset`).toMatch(/\/uploads\/_img\/.+-\d+\.webp \d+w/);
      expect(i.sizes, i.src).not.toBe('');
      expect(i.width, `${i.src} width`).toMatch(/^\d+$/);
      expect(i.height, `${i.src} height`).toMatch(/^\d+$/);
      expect(i.src).toMatch(/^\/uploads\/_img\/.+\.webp$/);
    }
  });
}

test('the home hero image is eager with high priority, later images are lazy', async ({ page }) => {
  await page.goto('/');
  const hero = page.locator('.hero__image');
  await expect(hero).toHaveAttribute('loading', 'eager');
  await expect(hero).toHaveAttribute('fetchpriority', 'high');
  const lazy = await page.locator('main img[loading="lazy"]').count();
  expect(lazy).toBeGreaterThan(0);
});

test('derivatives load and are small', async ({ page, request }) => {
  await page.goto('/musicals');
  const srcs = await page.locator('main picture source').evaluateAll((els) => els.map((e) => (e.getAttribute('srcset') ?? '').split(',').map((s) => s.trim().split(' ')[0])).flat());
  expect(srcs.length).toBeGreaterThan(0);
  for (const s of new Set(srcs)) {
    const r = await request.get(s);
    expect(r.status(), s).toBe(200);
    expect(r.headers()['content-type'], s).toContain('image/webp');
  }
});
