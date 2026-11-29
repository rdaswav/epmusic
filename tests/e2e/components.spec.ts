import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { fillBuyForm } from './support/buy-form';

const SHOW = '/the-prize/';
const PRODUCT = '/product-page/the-prize-complete-musical-package/';
const POST = '/post/how-to-prepare-for-your-primary-school-production/';
// Real pages that between them render every component.
const PAGES = ['/', '/musicals/', SHOW, PRODUCT, '/reviews/', '/ourclients/', '/blog/', POST, '/contact-8/', '/videos/'];
const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
// Keep the suite offline: YouTube poster requests get a 1px gif.
test.beforeEach(async ({ page }) => {
  await page.route('https://i.ytimg.com/**', (r) => r.fulfill({ status: 200, contentType: 'image/gif', body: PIXEL }));
});
const settings = JSON.parse(readFileSync('content/settings/settings.json', 'utf8'));

test('every musical card shows a price and the data attributes', async ({ page }) => {
  await page.goto('/musicals/');
  const cards = page.locator('[data-component="musical-card"]');
  expect(await cards.count()).toBeGreaterThanOrEqual(5);
  for (const card of await cards.all()) {
    await expect(card.locator('[data-zone="price"]')).toHaveText(/\$\d/);
    for (const a of ['data-roles', 'data-minutes', 'data-season']) {
      await expect(card).toHaveAttribute(a, /.+/);
    }
    await expect(card.locator('a[href^="/"]').first()).toBeVisible();
  }
});

test('buy form posts sku and performances; selector range matches settings', async ({ page }) => {
  await page.goto(PRODUCT);
  const form = page.locator('[data-component="buy-panel"] form');
  await expect(form).toHaveAttribute('action', '/api/checkout');
  await expect(form).toHaveAttribute('method', /post/i);
  await expect(form.locator('input[name="sku"]')).toHaveAttribute('value', /.+/);
  const values = await form.locator('select[name="performances"] option').evaluateAll((os) => os.map((o) => Number((o as HTMLOptionElement).value)));
  const { includedPerformances: inc, maxPerformances: max } = settings.licence;
  expect(values[0]).toBe(inc);
  expect(values.at(-1)).toBe(max);
  expect(values).toHaveLength(max - inc + 1);
  await expect(form.locator('select[name="performances"]')).toHaveValue(String(inc));
  await expect(page.locator('[data-zone="extra-price"]')).toContainText('$35');

  let body = '';
  await page.route('**/api/checkout', (route) => {
    body = route.request().postData() ?? '';
    return route.fulfill({ status: 200, body: 'ok' });
  });
  await form.locator('select[name="performances"]').selectOption(String(inc + 1));
  await fillBuyForm(form);
  await form.locator('button[type="submit"]').click();
  await expect.poll(() => body).toContain('sku=');
  expect(body).toContain(`performances=${inc + 1}`);
});

test('C-14: the perusal buy panel offers only mapped musicals and posts the choice', async ({ page }) => {
  await page.goto('/product-page/perusal-scripts-1/');
  const form = page.locator('[data-component="buy-panel"] form');
  const select = form.locator('select[name="musical"]');
  await expect(select).toHaveAttribute('required', '');
  await expect(form.locator('select[name="performances"]')).toHaveCount(0);
  await expect(form.locator('label[for="buy-musical"]')).toHaveText('Choose a musical');
  const options = await select.locator('option').evaluateAll((os) => os.map((o) => [(o as HTMLOptionElement).value, o.textContent]));
  expect(options).toEqual([['', ''], ['the-talent-show', 'The Talent Show'], ['whenigrowup', 'When I Grow Up']]);

  let body = '';
  await page.route('**/api/checkout', (route) => {
    body = route.request().postData() ?? '';
    return route.fulfill({ status: 200, body: 'ok' });
  });
  // Nothing is posted until a musical is chosen (and the questions are answered).
  await fillBuyForm(form);
  await form.locator('button[type="submit"]').click();
  expect(body).toBe('');
  await expect(select).toHaveAttribute('aria-invalid', 'true');
  await expect(select).toBeFocused();
  await select.selectOption('the-talent-show');
  await form.locator('button[type="submit"]').click();
  await expect.poll(() => body).toContain('musical=the-talent-show');
  expect(body).toContain('sku=perusal-scripts-1');
});

test('sticky CTA shows on phones and is hidden on desktop', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(SHOW);
  const cta = page.locator('[data-component="sticky-cta"]');
  await expect(cta).toBeVisible();
  const box = (await cta.locator('a').boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(cta).toBeHidden();
});

test('founder is in the first viewport at 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(SHOW);
  const f = page.locator('[data-variant="inline"]');
  const box = (await f.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(800);
  await expect(f.locator('img')).toBeVisible();
});

test('no horizontal scroll at 360px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const url of PAGES) {
    await page.goto(url);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, url).toBeLessThanOrEqual(0);
  }
});

test('no axe violations', async ({ page }) => {
  for (const url of PAGES) {
    await page.goto(url);
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations.map((v) => `${url} ${v.id}: ${v.help}`)).toEqual([]);
  }
});

test('video facade loads no iframe until clicked, then uses the nocookie host', async ({ page }) => {
  const thirdParty: string[] = [];
  page.on('request', (r) => { if (/^https:\/\/[^/]*youtube/.test(r.url()))thirdParty.push(r.url()); });
  await page.route('https://www.youtube-nocookie.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<p>player</p>' }));
  await page.goto(SHOW);
  const facade = page.locator('[data-component="video-facade"]');
  await facade.scrollIntoViewIfNeeded();
  await expect(facade.locator('iframe')).toHaveCount(0);
  expect(thirdParty).toEqual([]);
  const play = facade.locator('a');
  await expect(play).toHaveAccessibleName(/.+/);
  await expect(play).toHaveAttribute('href', /^https:\/\/www\.youtube\.com\/watch\?v=/);
  expect((await play.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await play.click();
  const frame = facade.locator('iframe');
  await expect(frame).toHaveCount(1);
  await expect(frame).toHaveAttribute('src', /^https:\/\/www\.youtube-nocookie\.com\/embed\/[\w-]+\?autoplay=1/);
  await expect(frame).toHaveAttribute('title', /.+/);
  await expect(frame).toHaveAttribute('loading', 'lazy');
});

test('audio list gives every sample with a file a lazy player on the samples bucket', async ({ page }) => {
  await page.goto(SHOW);
  const list = page.locator('[data-component="audio-list"]');
  // A song with no file (none today) would show its title only, never an empty player.
  await expect(list.locator('li[data-missing-audio] audio')).toHaveCount(0);
  const players = list.locator('audio');
  const n = await players.count();
  expect(n).toBeGreaterThan(0);
  for (let i = 0; i < n; i++) {
    await expect(players.nth(i)).toHaveAttribute('preload', 'none');
    await expect(players.nth(i)).toHaveAttribute('src', /^https:\/\/[^/]+\/.+\.(mp3|m4a)$/);
  }
  await expect(list.locator('li').first()).not.toBeEmpty();
});

test('script samples link to the PDFs', async ({ page }) => {
  await page.goto(SHOW);
  await expect(page.locator('[data-component="script-samples"] a[href^="/uploads/files/"]').first()).toBeVisible();
});

test('enquiry form labels are associated and required fields block submit', async ({ page }) => {
  for (const url of ['/', '/contact-8/']) {
    await page.goto(url);
    const form = page.locator('form#enquiry');
    await expect(form).toHaveAttribute('action', '/api/contact');
    await expect(form).toHaveAttribute('method', /post/i);
    for (const name of ['name', 'email', 'subject', 'message']) {
      const field = form.locator(`[name="${name}"]`);
      await expect(field).toHaveAttribute('required', '');
      await expect(field).toHaveAccessibleName(/.+/);
      const fid = await field.getAttribute('id');
      await expect(form.locator(`label[for="${fid}"]`)).toHaveText(/.+/);
    }
    await expect(form.locator('[name="email"]')).toHaveAttribute('autocomplete', 'email');
    await expect(form.locator('[role="status"][aria-live]')).toHaveCount(1);
    await expect(form.locator('.cf-turnstile')).toHaveCount(1);
    await expect(form.locator('[name="school"]')).toHaveCount(url === '/contact-8/' ? 1 : 0);
  }
  await page.goto('/');
  let posted = false;
  await page.route('**/api/contact', (r) => { posted = true; return r.fulfill({ status: 200, body: '{}' }); });
  const form = page.locator('form#enquiry');
  await form.locator('button[type="submit"]').click();
  expect(posted).toBe(false);
  expect(await form.locator('[name="name"]').evaluate((el) => (el as HTMLInputElement).validity.valueMissing)).toBe(true);
  await form.locator('[name="name"]').fill('A Teacher');
  await form.locator('[name="email"]').fill('teacher@example.com');
  await form.locator('[name="subject"]').fill('Hello');
  await form.locator('[name="message"]').fill('A question');
  await form.locator('button[type="submit"]').click();
  await expect(form.locator('[role="status"]')).toHaveText(settings.enquiryForm.success);
});

test('breadcrumb marks the current page', async ({ page }) => {
  await page.goto(SHOW);
  const nav = page.locator('nav[data-component="breadcrumb"]');
  await expect(nav).toHaveAttribute('aria-label', settings.ui.breadcrumbLabel);
  await expect(nav.locator('ol > li')).toHaveCount(2);
  await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
  await expect(nav.locator('li').last().locator('[aria-current="page"]')).toBeVisible();
});

test('testimonials render from content', async ({ page }) => {
  await page.goto('/reviews/');
  await expect(page.locator('figure[data-component="testimonial"] blockquote').first()).not.toBeEmpty();
});

test('client list renders from content', async ({ page }) => {
  await page.goto('/ourclients/');
  expect(await page.locator('[data-component="client-list"] li').count()).toBeGreaterThan(10);
});

test('blog cards render from content', async ({ page }) => {
  await page.goto('/blog/');
  const card = page.locator('[data-component="blog-card"]').first();
  await expect(card.locator('a[href^="/post/"]')).toBeVisible();
  await expect(card.locator('time')).toHaveText(/^\d{1,2} \w+ \d{4}$/);
});

test('article renders from content', async ({ page }) => {
  await page.goto(POST);
  await expect(page.locator('article[data-component="article"] h1')).toBeVisible();
});

test('no console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  for (const url of PAGES) {
    await page.goto(url);
    await page.waitForLoadState('networkidle');
  }
  expect(errors).toEqual([]);
});
