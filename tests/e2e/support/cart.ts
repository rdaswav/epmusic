// A-26: tests start with a cart already in the browser's localStorage (the same key and shape as src/lib/cart-client.ts).
import type { Page } from '@playwright/test';

export const CART_KEY = 'epmusic-cart';
export const PRIZE_PKG = 'the-prize-complete-musical-package';
export const PRIZE_CHOREO = 'the-prize-choreography-video';
export const PERUSAL = 'perusal-scripts-1';

export type Line = { sku: string; performances?: number; musical?: string };

/** Puts the lines in the cart before any page script runs (once per browser context, so a page that clears it stays cleared). */
export async function seedCart(page: Page, items: Line[]) {
  await page.addInitScript(([key, value]) => {
    try {
      if (!localStorage.getItem('__seeded')) { localStorage.setItem(key!, value!); localStorage.setItem('__seeded', '1'); }
    } catch { /* storage blocked */ }
  }, [CART_KEY, JSON.stringify({ items })]);
}

export const storedCart = (page: Page) =>
  page.evaluate((key) => { try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return 'unreadable'; } }, CART_KEY);
