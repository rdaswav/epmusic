import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// A-19: the unlisted /report page. The form posts to /api/report; every post is intercepted here, so no
// report reaches GitHub, Resend or R2. Turnstile's script is stubbed, so the suite makes no outside calls.
const SUCCESS = 'Thank you. Your report was received.';
const TOO_MANY = 'Too many reports. Please try again later.';
const NOT_SENT = 'Your report could not be sent. Please try again.';
const TOO_LARGE = 'That screenshot is larger than 3 MB. Choose a smaller image or send the report without it.';
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WIDTHS = [390, 768, 1280];

test.beforeEach(async ({ page }) => {
  await page.route('https://challenges.cloudflare.com/**', (r) => r.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
});

/** Every <loc> of the sitemap index, then of each sitemap (as in seo.spec.ts). */
async function sitemapUrls(request: APIRequestContext): Promise<string[]> {
  const index = await (await request.get('/sitemap-index.xml')).text();
  const subs = [...index.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]!).pathname);
  const urls: string[] = [];
  for (const s of subs) {
    const xml = await (await request.get(s)).text();
    urls.push(...[...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!));
  }
  return urls;
}

/** Records every /api/report post and answers it with the given status and JSON body. */
async function interceptReport(page: Page, status: number, body: unknown) {
  const posts: { contentType: string; body: string }[] = [];
  await page.route('**/api/report', async (route) => {
    const req = route.request();
    posts.push({ contentType: req.headers()['content-type'] ?? '', body: req.postData() ?? '' });
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  });
  return posts;
}

async function fillReport(page: Page) {
  await page.getByLabel('Design or layout').check();
  await page.getByLabel('Page address').fill('/musicals/');
  await page.getByLabel('Your report').fill('The header is hard to read on my phone.');
  await page.getByLabel('Your name (optional)').fill('Test Visitor');
  // The Turnstile widget normally adds this field after a real challenge; the suite stands in for it.
  await page.evaluate(() => {
    const i = document.createElement('input');
    i.type = 'hidden';
    i.name = 'cf-turnstile-response';
    i.value = 'test-token';
    document.querySelector('form')!.appendChild(i);
  });
}

test('the page renders with one h1, noindex, phone and email in the first viewport, and no sideways scroll', async ({ page }) => {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/report');
    await expect(page.locator('h1')).toHaveText('Report a problem or change');
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await expect(page.locator('[data-component="report-form"] form')).toHaveAttribute('action', '/api/report');
    const phone = page.locator('a[href^="tel:"]').first();
    const email = page.locator('a[href^="mailto:"]').first();
    for (const link of [phone, email]) {
      const box = await link.boundingBox();
      expect(box && box.y < 844, `${width}px: contact link in first viewport`).toBeTruthy();
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${width}px: sideways scroll`).toBeLessThanOrEqual(0);
  }
});

test('every field has a label, and the screenshot field is described by its help and error text', async ({ page }) => {
  await page.goto('/report');
  const unlabelled = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-component="report-form"] input:not([type="hidden"]), [data-component="report-form"] textarea')]
      .filter((el) => !el.labels?.length && !el.closest('label'))
      .map((el) => el.name));
  expect(unlabelled).toEqual([]);
  await expect(page.locator('input[name="screenshot"]')).toHaveAttribute('aria-describedby', /rep-screenshot-help/);
});

test('visible focus on the form controls', async ({ page }) => {
  await page.goto('/report');
  const name = page.getByLabel('Your name (optional)');
  await name.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  const outline = await name.evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(outline).not.toBe('none');
});

test('no axe violations', async ({ page }) => {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/report');
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(results.violations.map((v) => v.id), `${width}px`).toEqual([]);
  }
});

test('the page is not in the sitemap, the menu or the footer, and other pages do not link to it', async ({ page, request }) => {
  const urls = await sitemapUrls(request);
  expect(urls.filter((u) => /\/report\/?$/.test(new URL(u).pathname))).toEqual([]);
  for (const path of ['/', '/musicals/', '/contact-8/', '/request-invoice']) {
    await page.goto(path);
    await expect(page.locator('a[href="/report"], a[href="/report/"]')).toHaveCount(0);
  }
});

test('?page= and the same-site referrer pre-fill the page field, and the visitor can change it', async ({ page, baseURL }) => {
  await page.goto('/report?page=/the-prize/');
  await expect(page.getByLabel('Page address')).toHaveValue('/the-prize/');
  await page.goto('/report', { referer: new URL('/musicals/', baseURL).href });
  await expect(page.getByLabel('Page address')).toHaveValue('/musicals/');
  await page.getByLabel('Page address').fill('/blog/');
  await expect(page.getByLabel('Page address')).toHaveValue('/blog/');
});

test('the form posts the handler fields to /api/report, and a success response clears the form', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/report');
  const posts = await interceptReport(page, 200, { ok: true, filed: true, emailed: true, id: 'rpt_test', message: SUCCESS });
  await fillReport(page);
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(page.locator('[data-zone="success"]')).toHaveText(SUCCESS);
  await expect(page.getByLabel('Your report')).toHaveValue('');

  expect(posts).toHaveLength(1);
  const { contentType, body } = posts[0]!;
  expect(contentType).toMatch(/^multipart\/form-data/);
  for (const field of ['type', 'page', 'message', 'name', 'viewport', 'screenshot', 'cf-turnstile-response']) {
    expect(body, `field ${field}`).toContain(`name="${field}"`);
  }
  expect(body).toContain('design');
  expect(body).toContain('/musicals/');
  expect(body).toContain('The header is hard to read on my phone.');
  // The viewport is the window size at the time of sending (the browser's own inner size, which mobile emulation can differ from).
  const inner = await page.evaluate(() => `${window.innerWidth}x${window.innerHeight}`);
  expect(body).toContain(`name="viewport"\r\n\r\n${inner}\r\n`);
});

test('an error response shows the matching message, and the form keeps its values', async ({ page }) => {
  await page.goto('/report');
  const posts = await interceptReport(page, 429, { ok: false, error: TOO_MANY });
  await fillReport(page);
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(page.locator('[data-zone="error"]')).toHaveText(TOO_MANY);
  await expect(page.getByLabel('Your report')).toHaveValue('The header is hard to read on my phone.');
  expect(posts).toHaveLength(1);
});

test('a 502 response shows the report-not-sent message', async ({ page }) => {
  await page.goto('/report');
  await interceptReport(page, 502, { ok: false, error: NOT_SENT });
  await fillReport(page);
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(page.locator('[data-zone="error"]')).toHaveText(NOT_SENT);
});

test('a screenshot over 3 MB is refused in the browser and nothing is sent', async ({ page }) => {
  await page.goto('/report');
  const posts = await interceptReport(page, 200, { ok: true, filed: true, emailed: true, id: 'rpt_test', message: SUCCESS });
  await fillReport(page);
  const big = Buffer.alloc(3 * 1024 * 1024 + 1);
  PNG_SIGNATURE.copy(big);
  await page.locator('input[name="screenshot"]').setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: big });
  await expect(page.locator('[data-zone="screenshot-error"]')).toHaveText(TOO_LARGE);
  await expect(page.locator('input[name="screenshot"]')).toHaveAttribute('aria-invalid', 'true');
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(page.locator('[data-zone="screenshot-error"]')).toHaveText(TOO_LARGE);
  expect(posts).toHaveLength(0);
});

test('a small PNG is accepted in the browser and posted', async ({ page }) => {
  await page.goto('/report');
  const posts = await interceptReport(page, 200, { ok: true, filed: false, emailed: true, id: 'rpt_test', message: 'Your report was received, but it was not filed as an issue. The owner has been emailed.' });
  await fillReport(page);
  const small = Buffer.concat([PNG_SIGNATURE, Buffer.alloc(64)]);
  await page.locator('input[name="screenshot"]').setInputFiles({ name: 'shot.png', mimeType: 'image/png', buffer: small });
  await expect(page.locator('[data-zone="screenshot-error"]')).toBeEmpty();
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(page.locator('[data-zone="success"]')).toContainText('not filed as an issue');
  expect(posts[0]!.body).toContain('name="screenshot"; filename="shot.png"');
});

for (const width of WIDTHS) {
  test(`the form has no sideways scroll at ${width}px after a message appears`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/report');
    await interceptReport(page, 400, { ok: false, error: 'message is required' });
    await fillReport(page);
    await page.getByRole('button', { name: 'Send report' }).click();
    await expect(page.locator('[data-zone="error"]')).toContainText('Please check the form');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

// A-28: the line that says whether updates will be emailed. A status email goes only to a signed-in reporter, so
// the page asks the session (GET /api/manage/session) and says so. Answered by mocks here.
const NOT_SIGNED_IN = 'You are not signed in, so we cannot email you updates about this report.';
const sessionAnswer = (status: number, body: unknown) => (r: import('@playwright/test').Route) =>
  r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

test('signed in: the page says updates will be emailed to the signed-in address', async ({ page }) => {
  await page.route('**/api/manage/session', sessionAnswer(200, { ok: true, email: 'elisa@example.com' }));
  await page.goto('/report');
  const note = page.locator('[data-zone="account"]');
  await expect(note).toHaveText('You are signed in as elisa@example.com. We will email you about this report when something is ready.');
  await expect(note.getByRole('link')).toHaveCount(0);
});

test('signed out: the page says no updates will be emailed and links to sign in; the form still works', async ({ page }) => {
  await page.route('**/api/manage/session', sessionAnswer(401, { ok: false, error: 'unauthenticated', message: 'Please sign in again.' }));
  await page.goto('/report');
  const note = page.locator('[data-zone="account"]');
  await expect(note).toContainText(NOT_SIGNED_IN);
  await expect(note.getByRole('link', { name: 'Sign in first to get updates' })).toHaveAttribute('href', '/manage/');
  const posts = await interceptReport(page, 200, { ok: true, filed: true, emailed: true, id: 'rpt_test', message: SUCCESS });
  await fillReport(page);
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(page.locator('[data-zone="success"]')).toHaveText(SUCCESS);
  expect(posts).toHaveLength(1);
});

test('when the session cannot be read the page says nothing about email rather than guess', async ({ page }) => {
  await page.route('**/api/manage/session', sessionAnswer(500, { ok: false, error: 'server' }));
  await page.goto('/report');
  await page.waitForLoadState('networkidle');
  await expect(page.locator('[data-zone="account"]')).toBeHidden();
  await page.unroute('**/api/manage/session');
  await page.route('**/api/manage/session', (r) => r.abort());
  await page.goto('/report');
  await page.waitForLoadState('networkidle');
  await expect(page.locator('[data-zone="account"]')).toBeHidden();
});

test('no axe violations or sideways scroll with the signed-in or signed-out line', async ({ page }) => {
  for (const [status, body] of [[200, { ok: true, email: 'elisa.long.address.for.testing@example.com' }], [401, { ok: false, error: 'unauthenticated' }]] as const) {
    await page.route('**/api/manage/session', sessionAnswer(status, body));
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/report');
      await expect(page.locator('[data-zone="account"]')).toBeVisible();
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      expect(results.violations.map((v) => v.id), `${status} ${width}px`).toEqual([]);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${status} ${width}px: sideways scroll`).toBeLessThanOrEqual(0);
    }
    await page.unroute('**/api/manage/session');
  }
});
