// C-17: the questions on the buy page, before the Stripe step. The checkout endpoint is intercepted: no real service is called.
import { test, expect, type Locator, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { fillBuyForm } from './support/buy-form';

const PACKAGE = '/product-page/the-prize-complete-musical-package/';
const CHOREO = '/product-page/the-prize-choreography-video/';
const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const form = (page: Page) => page.locator('[data-component="buy-panel"] form');

test.beforeEach(async ({ page }) => {
  await page.route('https://i.ytimg.com/**', (r) => r.fulfill({ status: 200, contentType: 'image/gif', body: PIXEL }));
});

async function capture(page: Page, reply: { status: number; body: unknown } = { status: 200, body: { url: '/thank-you/' } }) {
  const seen: { body: string; headers: Record<string, string> }[] = [];
  await page.route('**/api/checkout', (route) => {
    seen.push({ body: route.request().postData() ?? '', headers: route.request().headers() });
    return route.fulfill({ status: reply.status, contentType: 'application/json', body: JSON.stringify(reply.body) });
  });
  return seen;
}

const names = (f: Locator) => f.locator('input:not([type="hidden"]), select').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).name));

test('a package asks the questions in the client\'s order, each with a label, and the help text', async ({ page }) => {
  await page.goto(PACKAGE);
  const f = form(page);
  expect(await names(f)).toEqual(['school', 'contactName', 'email', 'howHeard', 'howHeardOther', 'performances', 'performanceDates', 'performanceVenue']);
  // Every visible control has a label (by `for`), and the optional ones say "If known".
  for (const [name, label] of [
    ['school', 'School or organisation name'], ['contactName', 'Contact person'], ['email', 'Email address for the contact person'],
    ['howHeard', 'How did you hear about us?'], ['performances', 'Number of performances'],
    ['performanceDates', 'Date or dates of the performances'], ['performanceVenue', 'Venue of the performances'],
  ]) {
    await expect(f.getByLabel(label, { exact: true })).toHaveAttribute('name', name);
  }
  await expect(f.locator('#buy-dates-help')).toHaveText('If known');
  await expect(f.locator('#buy-venue-help')).toHaveText('If known');
  await expect(f.locator('#buy-email-help')).toContainText('licence and download links');
  // The five options, in order, after the empty first one; the performances select keeps its A-22 label.
  expect(await f.locator('select[name="howHeard"] option').allTextContents()).toEqual([
    '', 'Google search', 'Facebook or Instagram', 'Another school or teacher', 'An email from EPmusic', 'Other',
  ]);
  await expect(f.locator('select[name="performances"] option').first()).toHaveText(/\(Included in package\)/);
  // Maximum lengths are on the controls.
  await expect(f.locator('input[name="school"]')).toHaveAttribute('maxlength', '120');
  await expect(f.locator('input[name="performanceDates"]')).toHaveAttribute('maxlength', '200');
  await expect(f.locator('input[name="howHeardOther"]')).toHaveAttribute('maxlength', '120');
});

test('choreography and perusal products ask the reduced set: no performances, dates or venue', async ({ page }) => {
  await page.goto(CHOREO);
  expect(await names(form(page))).toEqual(['school', 'contactName', 'email', 'howHeard', 'howHeardOther']);
  await page.goto('/product-page/perusal-scripts-1/');
  expect(await names(form(page))).toEqual(['musical', 'school', 'contactName', 'email', 'howHeard', 'howHeardOther']);
});

test('required fields block the submit with messages tied to the fields; the first wrong field is focused', async ({ page }) => {
  const seen = await capture(page);
  await page.goto(PACKAGE);
  const f = form(page);
  await f.locator('button[type="submit"]').click();
  expect(seen).toHaveLength(0);
  const expected: Record<string, string> = {
    school: 'Please enter the school or organisation name.', contactName: 'Please enter the name of the contact person.',
    email: 'Please enter an email address.', howHeard: 'Please choose how you heard about us.',
  };
  for (const [name, message] of Object.entries(expected)) {
    const input = f.locator(`[name="${name}"]`);
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    // The message is in the element the control's aria-describedby points to.
    const ids = (await input.getAttribute('aria-describedby'))!.split(' ');
    const texts = await Promise.all(ids.map((id) => page.locator(`#${id}`).textContent()));
    expect(texts).toContain(message);
    await expect(f.locator(`[data-error-for="${name}"]`)).toHaveText(message);
  }
  await expect(f.locator('[name="school"]')).toBeFocused();
  // Optional answers are not flagged.
  for (const name of ['performanceDates', 'performanceVenue', 'performances']) {
    await expect(f.locator(`[name="${name}"]`)).not.toHaveAttribute('aria-invalid', 'true');
  }
  // Typing clears the message for that field only.
  await f.locator('[name="school"]').fill('St Test');
  await expect(f.locator('[data-error-for="school"]')).toBeEmpty();
  await expect(f.locator('[name="school"]')).not.toHaveAttribute('aria-invalid', 'true');
  await expect(f.locator('[name="email"]')).toHaveAttribute('aria-invalid', 'true');
});

test('a wrong email address gets its own message; fixing every field lets the form post', async ({ page }) => {
  const seen = await capture(page);
  await page.goto(PACKAGE);
  const f = form(page);
  await fillBuyForm(f, { email: 'not-an-email' });
  await f.locator('button[type="submit"]').click();
  expect(seen).toHaveLength(0);
  await expect(f.locator('[data-error-for="email"]')).toHaveText('Please enter a valid email address.');
  await expect(f.locator('[name="email"]')).toBeFocused();
  await f.locator('[name="email"]').fill('pat@school.example');
  await f.locator('button[type="submit"]').click();
  await expect.poll(() => seen.length).toBe(1);
});

test('"Other" reveals a required text box (up to 120 characters); any other option hides it again', async ({ page }) => {
  const seen = await capture(page);
  await page.goto(PACKAGE);
  const f = form(page);
  const box = f.locator('input[name="howHeardOther"]');
  const how = f.locator('select[name="howHeard"]');
  await expect(box).toBeHidden();
  await how.selectOption('other');
  await expect(box).toBeVisible();
  await expect(f.getByLabel('Please tell us how you heard about us')).toBeVisible();
  await expect(box).toHaveAttribute('maxlength', '120');
  await expect(box).toHaveAttribute('required', '');
  await fillBuyForm(f, { howHeard: 'other' });
  await f.locator('button[type="submit"]').click();
  expect(seen).toHaveLength(0);
  await expect(f.locator('[data-error-for="howHeardOther"]')).toHaveText('Please tell us how you heard about us.');
  await expect(box).toBeFocused();
  await box.fill('A friend at a conference');
  await how.selectOption('google');
  await expect(box).toBeHidden();
  await how.selectOption('other');
  await expect(box).toHaveValue(''); // hiding it forgets what was typed
  await box.fill('A friend at a conference');
  await f.locator('button[type="submit"]').click();
  await expect.poll(() => seen.length).toBe(1);
  expect(new URLSearchParams(seen[0].body).get('howHeardOther')).toBe('A friend at a conference');
});

test('the request carries every answer, and asks for JSON', async ({ page }) => {
  const seen = await capture(page);
  await page.goto(PACKAGE);
  const f = form(page);
  await f.locator('select[name="performances"]').selectOption('3');
  await fillBuyForm(f, {
    school: ' St Test Primary ', contactName: 'Pat Smith', email: 'pat@school.example', howHeard: 'school',
    performanceDates: '12 and 13 June', performanceVenue: 'The school hall',
  });
  await f.locator('button[type="submit"]').click();
  await expect.poll(() => seen.length).toBe(1);
  const p = new URLSearchParams(seen[0].body);
  expect(Object.fromEntries(p)).toEqual({
    sku: 'the-prize-complete-musical-package', school: ' St Test Primary ', contactName: 'Pat Smith', email: 'pat@school.example',
    howHeard: 'school', performances: '3', performanceDates: '12 and 13 June', performanceVenue: 'The school hall',
  });
  expect(seen[0].headers.accept).toContain('application/json');
  // The page goes to the address the server gave.
  await page.waitForURL('**/thank-you/**');
});

test('a choreography post carries the reduced set only', async ({ page }) => {
  const seen = await capture(page);
  await page.goto(CHOREO);
  const f = form(page);
  await fillBuyForm(f);
  await f.locator('button[type="submit"]').click();
  await expect.poll(() => seen.length).toBe(1);
  expect([...new URLSearchParams(seen[0].body).keys()].sort()).toEqual(['contactName', 'email', 'howHeard', 'school', 'sku']);
});

test('the server\'s message for a field is shown beside that field and focused; other failures show one plain message', async ({ page }) => {
  await capture(page, { status: 400, body: { error: 'x', errors: { email: 'Please enter a valid email address.' } } });
  await page.goto(PACKAGE);
  const f = form(page);
  await fillBuyForm(f);
  await f.locator('button[type="submit"]').click();
  await expect(f.locator('[data-error-for="email"]')).toHaveText('Please enter a valid email address.');
  await expect(f.locator('[name="email"]')).toBeFocused();
  await expect(f.locator('button[type="submit"]')).toBeEnabled();

  await page.unroute('**/api/checkout');
  await page.route('**/api/checkout', (r) => r.fulfill({ status: 500, contentType: 'text/plain', body: 'Checkout is not available right now.' }));
  await f.locator('button[type="submit"]').click();
  await expect(f.locator('[data-zone="form-error"]')).toHaveText('Sorry, we could not start checkout. Please check the form and try again.');
  await expect(f.locator('button[type="submit"]')).toBeEnabled();
});

test('focus is visible on every control and nothing scrolls sideways at 390 px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(PACKAGE);
  const f = form(page);
  const controls = f.locator('input:not([type="hidden"]), select, button[type="submit"]');
  await f.locator('select[name="howHeard"]').selectOption('other');
  const n = await controls.count();
  for (let i = 0; i < n; i++) {
    const c = controls.nth(i);
    await c.focus();
    const outline = await c.evaluate((el) => { const s = getComputedStyle(el); return { w: parseFloat(s.outlineWidth), style: s.outlineStyle }; });
    expect(outline.style, await c.getAttribute('name') ?? 'button').not.toBe('none');
    expect(outline.w).toBeGreaterThan(0);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const panel = await page.locator('[data-component="buy-panel"]').boundingBox();
  expect(panel!.x).toBeGreaterThanOrEqual(0);
  expect(panel!.x + panel!.width).toBeLessThanOrEqual(390);
  // Every control sits inside the panel.
  for (let i = 0; i < n; i++) {
    const b = (await controls.nth(i).boundingBox());
    if (b) expect(b.x + b.width).toBeLessThanOrEqual(390);
  }
});

test('the filled-in panel, with its error messages showing, has no accessibility violations', async ({ page }) => {
  await page.goto(PACKAGE);
  const f = form(page);
  await f.locator('select[name="howHeard"]').selectOption('other');
  await f.locator('button[type="submit"]').click();
  const results = await new AxeBuilder({ page }).include('[data-component="buy-panel"]').analyze();
  expect(results.violations, JSON.stringify(results.violations.map((v) => [v.id, v.nodes.length]))).toEqual([]);
});
