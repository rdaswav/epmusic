// C-18: products the editor has hidden from the buy page (`hideFromBuyPage: true`) keep their product page for old
// links, but the page is noindex and out of the sitemap. astro.config.mjs reads the list from here.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

/** Skus (file names) of the products whose front matter says `hideFromBuyPage: true`. */
export function hiddenProductSkus(root) {
  const dir = join(root, 'content/products');
  const out = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.md')).sort()) {
    const m = readFileSync(join(dir, f), 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (m && parse(m[1])?.hideFromBuyPage === true) out.push(f.slice(0, -3));
  }
  return out;
}

/** Their page paths, without a trailing slash (the form astro.config.mjs compares against). */
export const hiddenProductPaths = (root) => hiddenProductSkus(root).map((s) => `/product-page/${s}`);
