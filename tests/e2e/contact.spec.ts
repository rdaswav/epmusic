import { test, expect } from '@playwright/test';

// The contact page itself is built by A-13; the same EnquiryForm is on the home page.
test('the enquiry form has the Turnstile widget, its script, a honeypot, and posts to /api/contact', async ({ page }) => {
  await page.goto('/');
  const form = page.locator('form[data-component="enquiry-form"]').first();
  await expect(form).toHaveAttribute('action', '/api/contact');
  await expect(form.locator('.cf-turnstile')).toHaveAttribute('data-sitekey', /.*/);
  await expect(page.locator('script[src="https://challenges.cloudflare.com/turnstile/v0/api.js"]')).toHaveCount(1);
  await expect(form.locator('input[name="website"]')).toHaveAttribute('tabindex', '-1');
});

test('?error=1 shows the form error text for no-JS posts', async ({ page }) => {
  await page.goto('/?error=1');
  await expect(page.locator('form[data-component="enquiry-form"] [role="alert"]').first()).toHaveText(/call or email/);
});

test('the footer mailing-list form posts to Kit now that kitFormId is set', async ({ page }) => {
  await page.goto('/');
  const form = page.locator('[data-component="site-footer"] form[data-zone="mailing-list"]');
  await expect(form).not.toHaveAttribute('data-kit-pending', '');
  await expect(form).toHaveAttribute('action', /app\.kit\.com\/forms\/10248205\/subscriptions$/);
  await expect(form.locator('input[type="email"]')).toBeEnabled();
  await expect(form.locator('button')).toBeEnabled();
});
