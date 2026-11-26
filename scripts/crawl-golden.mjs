// Crawl the live EPmusic site once and freeze the rendered copy into golden/.
// Usage: node scripts/crawl-golden.mjs
// Uses the @playwright/test chromium (PLAYWRIGHT_BROWSERS_PATH must point at pre-installed browsers).
import { chromium, request } from '@playwright/test';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GOLDEN = path.join(ROOT, 'golden');
const PAGES = path.join(GOLDEN, 'pages');
const SITE = 'https://www.epmusic.com.au';
const SITEMAP_INDEX = `${SITE}/sitemap.xml`;
const EXTRA_URLS = [`${SITE}/credits`]; // live, in navigation, absent from sitemap
const EXPECTED_COUNT = 33;
const PROXY = process.env.HTTPS_PROXY || process.env.https_proxy;
const launchOptions = { headless: true, ...(PROXY ? { proxy: { server: PROXY } } : {}) };

const log = (...a) => console.log('[crawl-golden]', ...a);

function decodeXml(s) {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function locs(xml) {
  return [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map((m) => decodeXml(m[1]));
}

async function fetchText(api, url) {
  const res = await api.get(url, { timeout: 60000 });
  if (!res.ok()) throw new Error(`${url} -> HTTP ${res.status()}`);
  return res.text();
}

// Walk the sitemap index, then each child sitemap (recursing if a child is itself an index).
async function collectSitemapUrls(api) {
  const seen = new Set();
  const pageUrls = new Set();
  const childSitemaps = [];
  const queue = [SITEMAP_INDEX];
  while (queue.length) {
    const sm = queue.shift();
    if (seen.has(sm)) continue;
    seen.add(sm);
    const xml = await fetchText(api, sm);
    const found = locs(xml);
    if (/<sitemapindex[\s>]/.test(xml)) {
      childSitemaps.push(...found);
      queue.push(...found);
    } else {
      found.forEach((u) => pageUrls.add(u));
    }
    log(`sitemap ${sm}: ${found.length} <loc>`);
  }
  return { pageUrls: [...pageUrls], childSitemaps };
}

// Visible-page extraction. Runs inside the browser; must be self-contained.
function extractPage() {
  const WS = /[ \t\r\n\f\v]+/g;
  const clean = (s) => String(s ?? '').replace(WS, ' ').trim();
  const visible = (el) => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return false;
    return el.getClientRects().length > 0;
  };
  const TAGS = 'h1,h2,h3,h4,h5,h6,p,li,a,button,label,figcaption,blockquote';
  const originalUrl = (s) => {
    const m = s.match(/^(https:\/\/static\.wixstatic\.com\/media\/[^/?#]+)\/v1\//);
    return m ? m[1] : s;
  };

  const blocks = [];
  let prev = null;
  const push = (tag, text, href) => {
    if (!text || text === prev) return;
    prev = text;
    const b = { tag, text };
    if (href !== undefined) b.href = href;
    blocks.push(b);
  };

  // Document order: querySelectorAll returns elements in tree order.
  for (const el of document.querySelectorAll(`${TAGS},span`)) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'span') {
      // Only outermost spans that hold text directly (no block ancestor/descendant, no span ancestor).
      if (el.closest(TAGS)) continue;
      if (el.parentElement && el.parentElement.closest('span')) continue;
      if (el.querySelector(TAGS)) continue;
      if (!visible(el)) continue;
      push(tag, clean(el.innerText));
      continue;
    }
    if (!visible(el)) continue;
    const href = tag === 'a' ? el.href : undefined;
    push(tag, clean(el.innerText), href);
  }

  const inputs = [...document.querySelectorAll('input,textarea,select,button')].map((el) => {
    let label = '';
    if (el.labels && el.labels.length) {
      label = clean([...el.labels].map((l) => l.innerText).join(' '));
    }
    const labelledby = el.getAttribute('aria-labelledby');
    if (!label && labelledby) {
      label = clean(
        labelledby
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.innerText || '')
          .join(' ')
      );
    }
    const tag = el.tagName.toLowerCase();
    const type = el.getAttribute('type') || '';
    let text = '';
    if (tag === 'button') text = clean(el.innerText);
    else if (tag === 'input' && ['submit', 'button', 'reset'].includes(type)) text = el.value || '';
    return {
      tag,
      type,
      name: el.getAttribute('name') || '',
      placeholder: el.getAttribute('placeholder') || '',
      ariaLabel: el.getAttribute('aria-label') || '',
      label,
      text,
      visible: visible(el),
    };
  });

  const images = [...document.images]
    .map((img) => {
      let src = img.currentSrc || img.src || '';
      if (!src || src.startsWith('data:')) {
        src = img.getAttribute('data-src') || img.getAttribute('data-lazy-src') || src;
      }
      return { src: originalUrl(src), alt: img.getAttribute('alt') ?? '' };
    })
    .filter((i) => i.src && !i.src.startsWith('data:'));

  const iframes = [...document.querySelectorAll('iframe')].map((f) => {
    const src = f.getAttribute('src') || f.src || '';
    const m = src.match(/(?:youtube(?:-nocookie)?\.com\/(?:embed\/|watch\?v=)|youtu\.be\/)([\w-]{6,})/);
    return { src, youtubeId: m ? m[1] : null };
  });

  const links = [...document.querySelectorAll('a[href]')].map((a) => ({
    text: clean(a.innerText),
    href: a.href,
  }));

  const meta = document.querySelector('meta[name="description"]');
  return {
    title: document.title,
    metaDescription: meta ? meta.getAttribute('content') : null,
    blocks,
    inputs,
    images,
    iframes,
    links,
  };
}

async function dismissPopup(page) {
  const no = page.getByText('No thanks', { exact: true }).first();
  try {
    if (await no.isVisible({ timeout: 500 })) {
      await no.click({ timeout: 3000 });
      await page.waitForTimeout(500);
      log('  dismissed mailing-list popup');
    }
  } catch {
    // no popup
  }
}

async function scrollToBottom(page) {
  let y = 0;
  for (let i = 0; i < 400; i++) {
    const h = await page.evaluate(() => document.documentElement.scrollHeight);
    if (y >= h) break;
    y += 500;
    await page.evaluate((v) => window.scrollTo(0, v), y);
    await page.waitForTimeout(200);
  }
  await page.waitForTimeout(1000);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
}

function slugFor(url) {
  const p = new URL(url).pathname.replace(/^\/+|\/+$/g, '');
  return p === '' ? 'home' : p.replace(/\//g, '__');
}

async function crawlOne(browser, url) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  try {
    const response = await page.goto(url, { waitUntil: 'load', timeout: 60000 });
    const status = response ? response.status() : null;
    if (status === null || status >= 400) throw new Error(`HTTP ${status}`);
    await page.waitForTimeout(3000);
    await dismissPopup(page);
    await scrollToBottom(page);
    await dismissPopup(page);
    const data = await page.evaluate(extractPage);
    return { url, finalUrl: page.url(), status, ...data };
  } finally {
    await context.close();
  }
}

async function main() {
  const api = await request.newContext({ ...(PROXY ? { proxy: { server: PROXY } } : {}) });
  const { pageUrls } = await collectSitemapUrls(api);
  await api.dispose();

  const all = [...new Set([...pageUrls, ...EXTRA_URLS])];
  const excluded = [];
  const urls = all.filter((u) => {
    if (new URL(u).pathname.startsWith('/members-area/')) {
      excluded.push({ url: u, reason: 'member profile (private account page), not in Phase 1 inventory' });
      return false;
    }
    return true;
  });
  // Cross-check against the Phase 1 inventory.
  const counts = {
    pages: urls.filter((u) => !/\/(product-page|post)\//.test(new URL(u).pathname)).length,
    products: urls.filter((u) => new URL(u).pathname.startsWith('/product-page/')).length,
    posts: urls.filter((u) => new URL(u).pathname.startsWith('/post/')).length,
  };
  log(`URLs to crawl: ${urls.length} (expected ${EXPECTED_COUNT}); pages incl. blog+credits=${counts.pages}, products=${counts.products}, posts=${counts.posts}`);
  if (urls.length !== EXPECTED_COUNT) log(`  DIFFERENCE from expected count: ${urls.length - EXPECTED_COUNT}`);

  await rm(GOLDEN, { recursive: true, force: true });
  await mkdir(PAGES, { recursive: true });

  const browser = await chromium.launch(launchOptions);
  const indexUrls = {};
  const failed = [];
  try {
    for (const url of urls) {
      const file = `${slugFor(url)}.json`;
      let data = null;
      let lastErr = null;
      for (let attempt = 1; attempt <= 3 && !data; attempt++) {
        try {
          log(`${url} (attempt ${attempt})`);
          data = await crawlOne(browser, url);
        } catch (err) {
          lastErr = err;
          log(`  failed: ${err.message.split('\n')[0]}`);
        }
      }
      if (data) {
        data.crawledAt = new Date().toISOString();
        await writeFile(path.join(PAGES, file), JSON.stringify(data, null, 2) + '\n', 'utf8');
        indexUrls[url] = `pages/${file}`;
        log(`  ok: ${data.blocks.length} blocks, ${data.images.length} images, ${data.links.length} links`);
      } else {
        failed.push({ url, error: String(lastErr?.message || lastErr).split('\n')[0] });
      }
    }
  } finally {
    await browser.close();
  }

  const index = {
    crawledAt: new Date().toISOString(),
    urls: indexUrls,
    failed,
    excluded,
  };
  await writeFile(path.join(GOLDEN, 'index.json'), JSON.stringify(index, null, 2) + '\n', 'utf8');
  log(`done: ${Object.keys(indexUrls).length} pages written, ${failed.length} failed`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
