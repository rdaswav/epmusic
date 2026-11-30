// A-23: client feedback round 1, package 2. Founder links and the Jungle co-writer, the header "more" menu,
// the workshops photos and captions, the Christmas photo under the synopsis, the home reviews, and the
// removed invoice sentence in the purchase notes.
import { test, expect, type Page } from '@playwright/test';

const SHOWS = ['/whenigrowup', '/the-talent-show', '/itsajungleoutthere', '/the-prize', '/christmasmusical'];

test.describe('founder cards on the show pages link to Our team', () => {
  for (const slug of SHOWS) {
    test(`${slug}: Elisa's card is one link to /ourteam/ named from the team document`, async ({ page }) => {
      await page.goto(slug);
      const link = page.locator('.show-hero [data-component="founder-card"] a.founder__body').first();
      await expect(link).toHaveAttribute('href', '/ourteam/');
      await expect(link).toHaveAccessibleName('Elisa, Principal writer/composer');
      await expect(link.locator('.founder__photo')).toBeVisible();
    });
  }

  test('the founder link takes the reader to Our team', async ({ page }) => {
    await page.goto('/whenigrowup');
    await page.locator('.show-hero [data-component="founder-card"] a.founder__body').first().click();
    await expect(page).toHaveURL(/\/ourteam\/?$/);
    await expect(page.locator('h1')).toHaveCount(1);
  });

  test('the founder link shows a visible focus ring when reached by keyboard', async ({ page }, info) => {
    test.skip(info.project.name === 'phone', 'keyboard focus on desktop');
    await page.goto('/whenigrowup');
    const link = page.locator('.show-hero [data-component="founder-card"] a.founder__body').first();
    await link.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(link).toBeFocused();
    const outline = await link.evaluate((el) => getComputedStyle(el).outlineStyle);
    const shadow = await link.evaluate((el) => getComputedStyle(el).boxShadow);
    expect(outline !== 'none' || shadow !== 'none').toBe(true);
  });

  test('It\'s A Jungle Out There: Elisa then Renata (Co-writer), both linked to Our team', async ({ page }) => {
    await page.goto('/itsajungleoutthere');
    const cards = page.locator('.show-hero [data-component="founder-card"]');
    await expect(cards).toHaveCount(2);
    const names = await cards.locator('.founder__name').allTextContents();
    expect(names).toEqual(['Elisa', 'Renata']);
    await expect(cards.nth(1).locator('.founder__role')).toHaveText('Co-writer');
    for (let i = 0; i < 2; i++) {
      await expect(cards.nth(i).locator('a.founder__body')).toHaveAttribute('href', '/ourteam/');
    }
    await expect(cards.nth(1).locator('a.founder__body')).toHaveAccessibleName('Renata, Co-writer');
  });

  test('a show without writers keeps the single founder card', async ({ page }) => {
    await page.goto('/whenigrowup');
    await expect(page.locator('.show-hero [data-component="founder-card"]')).toHaveCount(1);
  });

  test('Elisa, her role and photo are in the first viewport on Jungle (phone)', async ({ page }, info) => {
    test.skip(info.project.name !== 'phone', 'phone layout');
    await page.goto('/itsajungleoutthere');
    const card = (await page.locator('.show-hero [data-component="founder-card"]').first().boundingBox())!;
    expect(card.y + card.height).toBeLessThanOrEqual(844);
  });
});

test.describe('header "more" menu', () => {
  const FOOTER_ONLY = ['blog', 'our clients', 'submissions', 'videos', 'credits'];

  async function openNav(page: Page, isMobile: boolean) {
    if (isMobile) {
      await page.locator('.site-header__toggle').click();
    }
  }

  test('the more button comes after contact and the footer keeps its links', async ({ page }, info) => {
    await page.goto('/');
    const labels = await page.locator('#site-nav > ul > li').evaluateAll((els) =>
      els.map((e) => (e.querySelector('.site-header__link') as HTMLElement | null)?.textContent?.trim() ?? ''),
    );
    expect(labels.slice(-2)).toEqual(['contact', 'more']);
    expect(labels.slice(0, 7)).toEqual(['about', 'musicals', 'our team', 'reviews', 'buy', 'workshops', 'contact']);
    for (const href of ['/blog', '/ourclients', '/submissions', '/videos', '/credits']) {
      await expect(page.locator(`footer a[href="${href}"]`).first()).toBeVisible();
    }
    void info;
  });

  test('the button is an accessible disclosure with the links inside', async ({ page, isMobile }) => {
    await page.goto('/');
    await openNav(page, isMobile);
    const button = page.locator('.site-header__more-button');
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(button).toHaveAttribute('aria-controls', 'site-more');
    const menu = page.locator('#site-more');
    await expect(menu).toBeHidden();
    const names = await menu.locator('a').allTextContents();
    expect(names.map((n) => n.trim())).toEqual(FOOTER_ONLY);
    const hrefs = await menu.locator('a').evaluateAll((els) => els.map((e) => e.getAttribute('href')));
    expect(hrefs).toEqual(['/blog', '/ourclients', '/submissions', '/videos', '/credits']);
  });

  test('Enter and Space open it, Escape closes it and returns focus to the button', async ({ page, isMobile }) => {
    await page.goto('/');
    await openNav(page, isMobile);
    const button = page.locator('.site-header__more-button');
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#site-more')).toBeVisible();
    // focus moves into the menu with Tab
    await page.keyboard.press('Tab');
    await expect(page.locator('#site-more a').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#site-more')).toBeHidden();
    await expect(button).toBeFocused();
    await page.keyboard.press(' ');
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Space');
    await expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  test('a click outside closes it', async ({ page, isMobile }) => {
    await page.goto('/');
    await openNav(page, isMobile);
    const button = page.locator('.site-header__more-button');
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await page.locator('main, .site-header__brand').first().click({ position: { x: 4, y: 4 } });
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#site-more')).toBeHidden();
  });

  test('focus leaving the group closes it', async ({ page, isMobile }) => {
    await page.goto('/');
    await openNav(page, isMobile);
    const button = page.locator('.site-header__more-button');
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    // Tab through the menu links and out of the group
    const count = await page.locator('#site-more a').count();
    for (let i = 0; i < count; i++) await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  test('a link in the menu opens its page', async ({ page, isMobile }) => {
    await page.goto('/');
    await openNav(page, isMobile);
    await page.locator('.site-header__more-button').click();
    await page.locator('#site-more a[href="/credits"]').click();
    await expect(page).toHaveURL(/\/credits\/?$/);
  });
});

test.describe('workshops photos and captions', () => {
  test('each caption sits under its own photo', async ({ page }) => {
    await page.goto('/workshops');
    const lead = page.locator('.intro__figure');
    await expect(lead.locator('img')).toHaveAttribute('src', /e8d01a65a5dd4e7d9219a13ba0c7042a/);
    await expect(lead.locator('figcaption')).toHaveText("Elisa from EPmusic with the St Luke's Primary School (VIC) cast of 'It's A Jungle Out There'");
    const figures = page.locator('.photos__figure');
    await expect(figures).toHaveCount(2);
    // A-25: the Port Melbourne figure holds two photos under one caption (see feedback-round-2.spec.ts)
    await expect(figures.nth(0).locator('img').first()).toHaveAttribute('src', /4cffa2d44a5642f59774e50d73cd4bb3/);
    await expect(figures.nth(0).locator('figcaption')).toHaveText('Elisa with the Year 4 students of Port Melbourne Primary School.');
    await expect(figures.nth(1).locator('img')).toHaveAttribute('src', /863b1444d3864598adc3f9a52ed1bc67/);
    await expect(figures.nth(1).locator('figcaption')).toHaveText("Elisa and the students of St Simon's Rowville in a choreography workshop.");
  });

  test('the classroom photo sits beside the Port Melbourne photo (A-25)', async ({ page }) => {
    await page.goto('/workshops');
    const pair = page.locator('.photos__figure').first().locator('.photos__pair img');
    await expect(pair).toHaveCount(2);
    await expect(pair.nth(1)).toHaveAttribute('src', /a4cd1da256144d0a87c298439c3121cd/);
    const leadSrc = await pair.nth(1).evaluate((img: HTMLImageElement) => img.currentSrc || img.src);
    const res = await page.request.get(leadSrc.replace(/^https?:\/\/[^/]+/, ''));
    expect(res.status()).toBe(200);
  });

  test('the photos have accurate alt text', async ({ page }) => {
    await page.goto('/workshops');
    const alt = await page.locator('.intro__figure img').getAttribute('alt');
    expect(alt).toMatch(/jungle/i);
    expect(alt).not.toMatch(/classroom/i);
    const simon = await page.locator('.photos__figure img').nth(2).getAttribute('alt');
    expect(simon).toMatch(/yellow/i);
    const classroom = await page.locator('.photos__pair img').nth(1).getAttribute('alt');
    expect(classroom).toMatch(/classroom/i);
  });
});

test.describe('The Christmas Story: St Joey\'s photo under the synopsis', () => {
  test('the photo sits under the synopsis text with its caption', async ({ page }) => {
    await page.goto('/christmasmusical');
    const block = page.locator('section.show__block', { has: page.locator('#show-synopsis') });
    const fig = block.locator('figure.show__photo');
    await expect(fig).toHaveCount(1);
    await expect(fig.locator('img')).toHaveAttribute('src', /fbec7949773741e9b6108dbaacaa3165/);
    await expect(fig.locator('figcaption')).toHaveText("St Joseph's Bombala in The Christmas Story");
    const alt = await fig.locator('img').getAttribute('alt');
    expect(alt).toMatch(/Merry Christmas/);
    const text = (await block.locator('.show__text').boundingBox())!;
    const photo = (await fig.boundingBox())!;
    expect(photo.y).toBeGreaterThanOrEqual(text.y + text.height - 1);
  });

  test('the photo is whole (no crop)', async ({ page }) => {
    await page.goto('/christmasmusical');
    const fit = await page.locator('figure.show__photo img').evaluate((img) => getComputedStyle(img).objectFit);
    expect(fit).not.toBe('cover');
  });

  test('other musicals have no photo under the synopsis', async ({ page }) => {
    await page.goto('/whenigrowup');
    await expect(page.locator('figure.show__photo')).toHaveCount(0);
  });
});

test.describe('home page: reviews replace the royalty-free text', () => {
  test('the strip shows the carousel of the three chosen reviews and the two notes (A-27)', async ({ page }) => {
    await page.goto('/');
    const strip = page.locator('[data-component="trust-bar"]');
    // A-27: the two older trust lines are no longer in the strip; the performances note and the royalty note are.
    await expect(strip).not.toContainText('written by experienced teachers');
    await expect(strip.locator('.trust__note')).toHaveCount(2);
    await expect(strip.locator('.trust__note').nth(0)).toHaveText(
      'Our musicals have been performed by schools and theatre groups all over Australia, New Zealand and India!',
    );
    await expect(strip.locator('.trust__note').nth(1)).toHaveText('We do NOT charge royalties.');
    const quotes = strip.locator('.testimonial');
    await expect(quotes).toHaveCount(3);
    const texts = await quotes.locator('.testimonial__quote').allTextContents();
    expect(texts[0]).toContain('Amazing show with incredible support');
    expect(texts[1]).toContain("I couldn't stop smiling");
    expect(texts[2]).toBe(
      "The task was made much easier with EPmusic's 'When I Grow Up'. The script is hilarious, the music is catchy and so much fun, and the parents were saying that it was the best school production they had ever seen! The children of St Bridget's are still singing the songs weeks later!",
    );
    await expect(quotes.nth(2).locator('.testimonial__by')).toContainText('JESSICA LA MARI / MUSIC TEACHER');
  });

  test('the royalty note is in the home strip (A-27) and the royalty-free wording stays off it', async ({ page }) => {
    await page.goto('/');
    const strip = page.locator('[data-component="trust-bar"]');
    await expect(strip).toContainText('We do NOT charge royalties.');
    await expect(strip).not.toContainText('royalty free');
    await page.goto('/whenigrowup');
    await expect(page.locator('body')).toContainText('EPmusic is royalty free!');
  });

  test('the home page keeps one h1 and no skipped heading levels', async ({ page }) => {
    await page.goto('/');
    const levels = await page.evaluate(() => [...document.querySelectorAll('main h1, main h2, main h3')].map((h) => Number(h.tagName[1])));
    expect(levels.filter((l) => l === 1)).toHaveLength(1);
    for (let i = 1; i < levels.length; i++) expect(levels[i]! - levels[i - 1]!).toBeLessThanOrEqual(1);
  });
});

test.describe('purchase notes', () => {
  test('the invoice sentence is gone from the buy page and product pages, the rest stays', async ({ page }) => {
    await page.goto('/shopprimaryschoolmusicals');
    const body = page.locator('main');
    await expect(body).not.toContainText('credit card or bank transfer');
    await page.goto('/product-page/the-christmas-story');
    await expect(page.locator('main')).not.toContainText('credit card or bank transfer');
    await expect(page.locator('.buy__note').first()).toHaveText('Please note: due to the non-returnable nature of digital products, there are no refunds.');
    await expect(page.locator('main')).toContainText('If you would like to order a physical, ring-bound copy of the script, please let us know!');
  });
});
