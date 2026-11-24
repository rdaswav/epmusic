// A-14: Tina islands. Runs against the built site (astro preview, workerd).
// Every page carries one primary island (its main document) and loads no editor code for visitors:
// the bridge is fetched only when a page sits inside the admin iframe.
import { test, expect } from '@playwright/test';
import { readdirSync } from 'node:fs';

const names = (dir: string, ext: string) => readdirSync(dir).filter((f) => f.endsWith(ext)).map((f) => f.slice(0, -ext.length));

const pages = [
  '/', '/musicals', '/reviews', '/ourteam', '/ourclients', '/workshops', '/videos', '/contact-8', '/submissions', '/credits',
  '/blog', '/shopprimaryschoolmusicals', '/request-invoice', '/thank-you', '/privacy', '/terms',
  ...names('content/musicals', '.md').map((s) => `/${s}`),
  ...names('content/products', '.md').map((s) => `/product-page/${s}`),
  ...names('content/posts', '.md').map((s) => `/post/${s}`),
];

test.describe('islands on every page', () => {
  for (const url of pages) {
    test(`${url}: one primary island, markers point at registered islands`, async ({ page }) => {
      const bridgeRequests: string[] = [];
      page.on('request', (r) => { if (/\/admin\/|bridge/.test(r.url())) bridgeRequests.push(r.url()); });
      await page.goto(url);
      await expect(page.locator('[data-tina-island-primary]')).toHaveCount(1);
      const markers = await page.locator('[data-tina-island]').evaluateAll((els) => els.map((e) => e.getAttribute('data-tina-island')!));
      // Header and footer (Site settings) plus at least the page's own region.
      expect(markers.length).toBeGreaterThanOrEqual(3);
      expect(markers.some((m) => m.startsWith('/tina-island/site-header'))).toBe(true);
      expect(markers.some((m) => m.startsWith('/tina-island/site-footer'))).toBe(true);
      for (const m of markers) expect(m).toMatch(/^\/tina-island\/[a-z-]+(\?.*)?$/);
      // Visitors never load the editor bridge (it loads only inside the admin iframe).
      expect(bridgeRequests).toEqual([]);
      expect(await page.evaluate(() => (window as unknown as { __tinaBootstrap?: number }).__tinaBootstrap)).toBeUndefined();
    });
  }

  test('the only script a page gets from islands is the inline iframe-only bootstrap (no script src, no bundle)', async ({ page }) => {
    await page.goto('/musicals');
    const srcs = await page.locator('script[src]').evaluateAll((els) => els.map((e) => e.getAttribute('src')));
    expect(srcs.filter((s) => /tina|bridge|admin/i.test(s ?? ''))).toEqual([]);
    const inline = await page.locator('script:not([src])').evaluateAll((els) => els.map((e) => e.textContent ?? ''));
    const bootstraps = inline.filter((t) => t.includes('/admin/bridge.js'));
    expect(bootstraps.length).toBeGreaterThan(0);
    for (const t of bootstraps) expect(t).toContain('window.self !== window.top');
  });

  test('each musical card on the listing is its own island (the list item), fed per musical', async ({ page }) => {
    await page.goto('/musicals');
    const cards = page.locator('ul.listing__grid > li[data-tina-island^="/tina-island/musical-card?slug="]');
    await expect(cards).toHaveCount(names('content/musicals', '.md').length);
    await expect(page.locator('ul.listing__grid > li[data-tina-island] [data-zone="price"]')).toHaveCount(names('content/musicals', '.md').length);
  });

  test('click-to-edit markers are present on prices (product document) and review attribution', async ({ page }) => {
    await page.goto('/the-prize');
    await expect(page.locator('[data-component="buy-panel"] [data-zone="price"][data-tina-field$="---products.price"]')).toHaveCount(1);
    await page.goto('/reviews');
    await expect(page.locator('.testimonial__line[data-tina-field$=".attribution"]').first()).toBeVisible();
  });
});

test.describe('island route', () => {
  test('rejects anything but the editor\'s preview POST', async ({ request }) => {
    expect((await request.get('/tina-island/site-header')).status()).toBe(405);
    const noType = await request.post('/tina-island/site-header', { data: '{}' });
    expect(noType.status()).toBe(404);
  });

  test('knows the registered islands and refuses unknown ones', async ({ request }) => {
    const headers = { 'content-type': 'application/x-tina-preview+json' };
    expect((await request.post('/tina-island/no-such-island', { headers, data: '{}' })).status()).toBe(404);
    // A registered island passes the guards. Rendering reads content through Tina's GraphQL, which exists only
    // while `tinacms dev` or TinaCloud is running, so under preview the render may answer 500; it must not 404/405.
    const res = await request.post('/tina-island/site-footer', { headers, data: '{}' });
    expect([200, 500]).toContain(res.status());
  });
});
