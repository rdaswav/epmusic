// A-27: client feedback round 2b. The fact chips have one colour per fact (show pages and cards alike), and the
// home opening strip is one row of three: a quote carousel, the performances note and the royalty note.
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';

// The carousel holds every review the home page lists (content/pages/home.json).
const N = (JSON.parse(readFileSync('content/pages/home.json', 'utf8')).featuredReviews as unknown[]).length;
const SHOWS = ['/whenigrowup', '/the-talent-show', '/itsajungleoutthere', '/the-prize', '/christmasmusical'];
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

// The six fact colours (src/themes/familiar.css), as the browser reports them.
const FACT_RGB: Record<string, string> = {
  ages: 'rgb(159, 220, 184)',
  duration: 'rgb(127, 185, 232)',
  featuredRoles: 'rgb(251, 201, 221)',
  ensembleSize: 'rgb(185, 166, 234)',
  songs: 'rgb(251, 233, 138)',
  cost: 'rgb(247, 180, 138)',
};

// Timers in the carousel run on a clock we control: frozen at a fixed time, advanced with runFor.
const freeze = async (page: Page) => {
  await page.clock.install({ time: new Date('2026-11-30T10:00:00') });
  await page.clock.pauseAt(new Date('2026-11-30T10:00:01'));
};

const chipColours = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.fact-pill')].map((el) => ({
      fact: el.closest<HTMLElement>('[data-fact]')?.dataset.fact ?? '',
      background: getComputedStyle(el).backgroundColor,
      colour: getComputedStyle(el).color,
    })),
  );

test.describe('fact chips: one fixed colour per fact', () => {
  test('every show page shows each fact in its colour, with dark text', async ({ page }) => {
    for (const slug of SHOWS) {
      await page.goto(slug);
      const chips = await chipColours(page);
      expect(chips.length, slug).toBeGreaterThan(0);
      for (const c of chips) {
        expect(c.background, `${slug} ${c.fact}`).toBe(FACT_RGB[c.fact]);
        expect(c.colour, `${slug} ${c.fact}`).toBe('rgb(27, 36, 34)');
      }
    }
  });

  test('the musical cards show the same colours as the show pages', async ({ page }) => {
    await page.goto('/musicals');
    const chips = await chipColours(page);
    expect(chips.length).toBeGreaterThan(0);
    for (const c of chips) expect(c.background, c.fact).toBe(FACT_RGB[c.fact]);
  });
});

test.describe('home opening strip: one row of three', () => {
  test('at 1280 px the quotes and the two notes share one row, the quotes widest', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/');
    const strip = page.locator('[data-component="trust-bar"]');
    const quotes = (await strip.locator('.quotes').boundingBox())!;
    const notes = await strip.locator('.trust__note').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()));
    expect(notes).toHaveLength(2);
    // Side by side: the notes start to the right of the quotes, in order, and overlap the quotes' height.
    expect(notes[0]!.x).toBeGreaterThan(quotes.x + quotes.width - 1);
    expect(notes[1]!.x).toBeGreaterThan(notes[0]!.x + notes[0]!.width - 1);
    for (const n of notes) {
      expect(n.y).toBeLessThan(quotes.y + quotes.height);
      expect(n.y + n.height).toBeGreaterThan(quotes.y);
    }
    expect(quotes.width).toBeGreaterThan(notes[0]!.width);
    expect(quotes.width).toBeGreaterThan(notes[1]!.width);
  });

  test('at 390 px the three items are stacked, with no sideways scroll', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto('/');
    const strip = page.locator('[data-component="trust-bar"]');
    const quotes = (await strip.locator('.quotes').boundingBox())!;
    const notes = await strip.locator('.trust__note').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()));
    expect(notes[0]!.y).toBeGreaterThanOrEqual(quotes.y + quotes.height - 1);
    expect(notes[1]!.y).toBeGreaterThanOrEqual(notes[0]!.y + notes[0]!.height - 1);
    for (const n of notes) expect(n.x).toBeCloseTo(quotes.x, 0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('the strip has no axe violations', async ({ page }) => {
    await page.goto('/');
    const results = await new AxeBuilder({ page }).include('[data-component="trust-bar"]').analyze();
    expect(results.violations).toEqual([]);
  });
});

test.describe('quote carousel', () => {
  const quotes = (page: Page) => page.locator('[data-component="trust-bar"] [data-quote-slide]');
  const current = (page: Page) => page.locator('[data-component="trust-bar"] [data-quote-slide][data-current]');

  test('is a labelled carousel with one slide group per quote, named 1 of N to N of N', async ({ page }) => {
    await page.goto('/');
    const region = page.getByRole('region', { name: 'Featured quotes' });
    await expect(region).toHaveAttribute('aria-roledescription', 'carousel');
    // Hidden slides leave the accessibility tree, so the groups are found with includeHidden.
    await expect(region.getByRole('group', { name: `1 of ${N}`, exact: true, includeHidden: true })).toHaveCount(1);
    await expect(region.getByRole('group', { name: `2 of ${N}`, exact: true, includeHidden: true })).toHaveCount(1);
    await expect(region.getByRole('group', { name: `${N} of ${N}`, exact: true, includeHidden: true })).toHaveCount(1);
    await expect(region.getByRole('group', { name: `2 of ${N}`, exact: true })).toBeHidden();
    await expect(region.getByRole('button', { name: 'Previous quote' })).toBeVisible();
    await expect(region.getByRole('button', { name: 'Next quote' })).toBeVisible();
    await expect(region.getByRole('button', { name: 'Pause' })).toBeVisible();
    // Only one slide is shown at a time.
    await expect(current(page)).toHaveCount(1);
    await expect(quotes(page).nth(0)).toHaveAttribute('data-current', '');
  });

  test('advances by itself about every 7 seconds, with silent status updates', async ({ page }) => {
    await freeze(page);
    await page.goto('/');
    const status = page.locator('[data-quotes-status]');
    await expect(status).toHaveAttribute('aria-live', 'off');
    await page.clock.runFor(6000);
    await expect(quotes(page).nth(0)).toHaveAttribute('data-current', '');
    await page.clock.runFor(1500);
    await expect(quotes(page).nth(1)).toHaveAttribute('data-current', '');
    await expect(status).toHaveText(`2 of ${N}`);
    await expect(status).toHaveAttribute('aria-live', 'off');
  });

  test('pauses while the pointer is over it', async ({ page }) => {
    await freeze(page);
    await page.goto('/');
    await page.locator('[data-component="trust-bar"] .quotes').hover();
    await page.clock.runFor(21000);
    await expect(quotes(page).nth(0)).toHaveAttribute('data-current', '');
    await page.mouse.move(0, 0);
    await page.clock.runFor(7500);
    await expect(quotes(page).nth(1)).toHaveAttribute('data-current', '');
  });

  test('pauses while focus is inside it, and resumes when focus leaves', async ({ page }) => {
    await freeze(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Next quote' }).focus();
    await page.clock.runFor(21000);
    await expect(quotes(page).nth(0)).toHaveAttribute('data-current', '');
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await page.clock.runFor(7500);
    await expect(quotes(page).nth(1)).toHaveAttribute('data-current', '');
  });

  test('the Pause button stops the timer and Play starts it again', async ({ page }) => {
    await freeze(page);
    await page.goto('/');
    const toggle = page.getByRole('button', { name: 'Pause' });
    await toggle.click();
    await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
    await page.mouse.move(0, 0);
    await page.clock.runFor(21000);
    await expect(quotes(page).nth(0)).toHaveAttribute('data-current', '');
    await page.getByRole('button', { name: 'Play' }).click();
    await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
    await page.mouse.move(0, 0);
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await page.clock.runFor(7500);
    await expect(quotes(page).nth(1)).toHaveAttribute('data-current', '');
  });

  test('previous and next move the quotes, the status is announced politely, and the buttons are 44 px', async ({ page }) => {
    await page.goto('/');
    const status = page.locator('[data-quotes-status]');
    await page.getByRole('button', { name: 'Next quote' }).click();
    await expect(quotes(page).nth(1)).toHaveAttribute('data-current', '');
    await expect(status).toHaveAttribute('aria-live', 'polite');
    await page.getByRole('button', { name: 'Previous quote' }).click();
    await page.getByRole('button', { name: 'Previous quote' }).click();
    await expect(quotes(page).nth(N - 1)).toHaveAttribute('data-current', '');
    await expect(status).toHaveText(`${N} of ${N}`);
    for (const name of ['Previous quote', 'Next quote', 'Pause']) {
      const box = (await page.getByRole('button', { name }).boundingBox())!;
      expect(box.height, name).toBeGreaterThanOrEqual(44);
      expect(box.width, name).toBeGreaterThanOrEqual(44);
    }
  });

  test('the carousel keeps the height of its tallest quote', async ({ page }) => {
    await page.goto('/');
    const region = page.locator('[data-component="trust-bar"] .quotes');
    const first = (await region.boundingBox())!.height;
    for (let i = 0; i < 2; i++) {
      await page.getByRole('button', { name: 'Next quote' }).click();
      expect(Math.abs((await region.boundingBox())!.height - first)).toBeLessThan(1);
    }
  });

  test.describe('with reduced motion', () => {
    test.use({ reducedMotion: 'reduce' });

    test('shows one quote, does not advance by itself, and the buttons still work', async ({ page }) => {
      await freeze(page);
      await page.goto('/');
      await page.clock.runFor(21000);
      await expect(quotes(page).nth(0)).toHaveAttribute('data-current', '');
      await expect(page.locator('[data-component="trust-bar"] [data-quote-slide]:visible')).toHaveCount(1);
      await expect(page.getByRole('button', { name: 'Pause' })).toBeHidden();
      await page.getByRole('button', { name: 'Next quote' }).click();
      await expect(quotes(page).nth(1)).toHaveAttribute('data-current', '');
      await page.getByRole('button', { name: 'Previous quote' }).click();
      await expect(quotes(page).nth(0)).toHaveAttribute('data-current', '');
    });
  });

  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });

    test('every quote is shown stacked, with no controls', async ({ page }) => {
      await page.goto('/');
      const slides = page.locator('[data-component="trust-bar"] [data-quote-slide]');
      await expect(slides).toHaveCount(N);
      for (const s of await slides.all()) await expect(s).toBeVisible();
      await expect(page.locator('[data-quotes-controls]')).toBeHidden();
      await expect(page.locator('[data-component="trust-bar"] .trust__note').first()).toBeVisible();
    });
  });
});

test.describe('home strip accessibility', () => {
  test('the home page keeps one h1 and the strip adds no headings', async ({ page }) => {
    await page.goto('/');
    const inStrip = await page.locator('[data-component="trust-bar"] h1, [data-component="trust-bar"] h2, [data-component="trust-bar"] h3').count();
    expect(inStrip).toBe(0);
    await expect(page.locator('h1')).toHaveCount(1);
  });
});
