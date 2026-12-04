/**
 * Island loaders: one entry per editable region type. `load` reads the region's documents through
 * `requestWithMetadata` (see ./data.ts). Pages import this (not the components) so a page only bundles
 * the CSS of the regions it uses; ./registry.ts pairs each loader with its component for the
 * on-demand /tina-island/<name> route, so the live preview is the page's own markup.
 * `wrapper` must be what the page renders around the region.
 *
 * Order inside a primary region's `load` matters: the first document it reads is the form the editor opens.
 */
import { buildCartDisplay } from '../lib/cart-client';
import { cartPageText } from '../lib/cart-text';
import { invoiceWording } from '../lib/invoice-request';
import { bodyText, pageMeta, productDescription } from '../lib/seo';
import {
  cardDocs, clientsDoc, listMusicals, listPosts, listProducts, listReviews, listTeam,
  musicalDoc, pageDoc, postDoc, productDoc, reviewDoc, settingsDoc, teamDoc,
} from './data';


type Params = Record<string, string>;
type Props = Record<string, any>;
interface IslandDef {
  load: (params: Params) => Promise<Props>;
  wrapper: { tag: string; className?: string };
}

/** Wrapper that does not take part in layout, so the page looks exactly as it did without islands. */
const block = { tag: 'div', className: 'tina-island' };
/** The island's wrapper is the list item the page used to render. */
const item = { tag: 'li' };

/** Title and description (lib/seo.ts): the content's seo fields first, else the fallback name. Image optional. */
const seo = (doc: any, fallback: string, extra: { image?: string | null; imageAlt?: string | null } = {}) =>
  pageMeta({ seo: doc?.seo, name: fallback, ...extra });

/** The writer's team document (the one marked `founder`), loaded on its own so edits show in the preview. */
async function founderDoc() {
  const f = (await listTeam()).find((t) => t.founder);
  return f ? teamDoc(f._sys.filename) : undefined;
}

/**
 * A-26: the products the buy page lists (not hidden by the editor), the perusal product, the extra licence and the
 * display data the cart pages use for names, prices and totals (shown only; the Worker never reads it).
 */
async function cartCatalogue(settings: Awaited<ReturnType<typeof settingsDoc>>) {
  const products = [];
  const sold = [];
  let perusal: Awaited<ReturnType<typeof productDoc>> | null = null;
  let licence: Awaited<ReturnType<typeof productDoc>> | null = null;
  for (const p of (await listProducts()).filter((p) => p.available !== false)) {
    const doc = await productDoc(p._sys.filename);
    if (doc.kind === 'perusal' && !perusal) perusal = doc;
    if (doc.kind === 'licence' && !licence) licence = doc;
    sold.push(doc);
    if (!doc.hideFromBuyPage) products.push(doc);
  }
  return { products, perusal, licence, display: buildCartDisplay(sold as any, licence, settings as any) };
}

export const defs = {
  // ---- Site-wide regions (Site settings)
  'site-header': {
    wrapper: block,
    load: async (p: Params) => ({ settings: await settingsDoc(), path: p.path, sticky: p.sticky === '1' }),
  },
  'site-footer': {
    wrapper: block,
    load: async () => ({ settings: await settingsDoc() }),
  },
  // The home opening strip (A-27): the quote carousel (the home page's featured reviews, in order), the
  // performances note from the home page, and the trust lines ticked for the strip in Site settings.
  'trust-bar': {
    wrapper: block,
    load: async () => {
      const home = await pageDoc('home');
      const reviews = [];
      for (const f of (home.featuredReviews ?? []) as Array<{ review?: { _sys?: { filename: string } } | null; excerpt?: string | null } | null>) {
        if (!f?.review?._sys) continue;
        const r = await reviewDoc(f.review._sys.filename);
        reviews.push({ quote: f.excerpt?.trim() || r.quote, attribution: r.attribution ?? [], musical: r.musical ?? null });
      }
      return { settings: await settingsDoc(), home, reviews };
    },
  },

  // ---- Home (content/pages/home.json)
  'home-hero': {
    wrapper: block,
    load: async () => {
      const home = await pageDoc('home');
      const settings = await settingsDoc();
      const founder = await founderDoc();
      return { home, settings, founder, meta: seo(home, settings.siteName, { image: home.heroImage, imageAlt: home.heroImageAlt }) };
    },
  },
  'home-musicals': {
    wrapper: block,
    load: async () => {
      const home = await pageDoc('home');
      const settings = await settingsDoc();
      const cards = [];
      for (const m of await listMusicals()) cards.push(await cardDocs(m._sys.filename));
      return { home, settings, cards };
    },
  },
  // `part`: "intro" (the about section) or "rest" (the teal band of the remaining text blocks); see HomeAbout.
  'home-about': { wrapper: block, load: async (p: Params) => ({ home: await pageDoc('home'), part: p.part === 'rest' ? 'rest' : 'intro' }) },
  'home-gallery': { wrapper: block, load: async () => ({ home: await pageDoc('home') }) },
  'home-contact': {
    wrapper: block,
    load: async () => ({ home: await pageDoc('home'), settings: await settingsDoc() }),
  },

  // ---- Musicals listing (content/pages/musicals.json)
  'listing-head': {
    wrapper: block,
    load: async () => {
      const page = await pageDoc('musicals');
      const settings = await settingsDoc();
      return { page, settings, meta: seo(page, settings.siteName) };
    },
  },
  'musical-card': {
    wrapper: item,
    load: async (p: Params) => ({ ...(await cardDocs(p.slug!)), settings: await settingsDoc(), level: 2 }),
  },
  'listing-note': { wrapper: block, load: async () => ({ page: await pageDoc('musicals') }) },

  // ---- Buy page (content/pages/shopprimaryschoolmusicals.json) and products
  shop: {
    wrapper: block,
    load: async () => {
      const page = await pageDoc('shopprimaryschoolmusicals');
      const settings = await settingsDoc();
      // C-18: products the editor has hidden (the generic perusal script, the extra licence) are not listed. The perusal
      // product is still handed over: each musical with a mapped PDF gets its own perusal row.
      const { products, perusal, display, licence } = await cartCatalogue(settings);
      const text = cartPageText(settings.cart as Record<string, string | null> | null);
      return { page, settings, products, perusal, licence, display, text, meta: seo(page, settings.siteName) };
    },
  },
  product: {
    wrapper: block,
    load: async (p: Params) => {
      const product = await productDoc(p.sku!);
      const settings = await settingsDoc();
      // The musical that owns this product sets the button wording ("Buy musical" or "Buy video").
      const ownerRef = product.musical as { _sys?: { filename: string } } | null | undefined;
      const owner = ownerRef?._sys ? await musicalDoc(ownerRef._sys.filename) : undefined;
      const buyLabel = product.kind === 'choreography' ? owner?.choreography?.buyLabel : owner?.buyLabel;
      const description = productDescription({ name: product.name, body: product.body, price: product.price, fallback: owner?.tagline });
      const meta = pageMeta({ seo: product.seo, name: product.name, description, image: product.image, imageAlt: product.imageAlt });
      return { product, settings, buyLabel, meta };
    },
  },

  // ---- Show pages (content/musicals/<slug>.md)
  show: {
    wrapper: block,
    load: async (p: Params) => {
      const musical = await musicalDoc(p.slug!);
      const settings = await settingsDoc();
      const founder = await founderDoc();
      // A-23: the writers listed on the musical (in order). Empty = the founder card alone.
      const writers = [];
      for (const w of (musical.writers ?? []) as Array<{ member?: { _sys?: { filename: string } } | null } | null>) {
        if (w?.member?._sys) writers.push(await teamDoc(w.member._sys.filename));
      }
      const pkgName = musical.package?._sys?.filename as string | undefined;
      const pkg = pkgName ? await productDoc(pkgName) : null;
      const products = await listProducts();
      const choreoProductSlug = products.find((x) => x.kind === 'choreography' && x.musical?.title === musical.title)?._sys.filename ?? null;
      const meta = pageMeta({
        seo: musical.seo, name: musical.title, description: musical.tagline, image: musical.poster, imageAlt: musical.posterAlt,
      });
      // The choreography video product is offered under the buy box (add to cart with the musical).
      const choreo = choreoProductSlug ? await productDoc(choreoProductSlug) : null;
      const { display } = await cartCatalogue(settings);
      const text = cartPageText(settings.cart as Record<string, string | null> | null);
      return { musical, settings, pkg, founder, writers, choreoProductSlug, choreo, display, text, meta };
    },
  },

  // ---- Pages whose whole body is one page document
  reviews: {
    wrapper: block,
    load: async () => {
      const page = await pageDoc('reviews');
      const settings = await settingsDoc();
      const reviews = [];
      for (const r of await listReviews()) reviews.push(await reviewDoc(r._sys.filename));
      return { page, reviews, meta: seo(page, settings.siteName) };
    },
  },
  team: {
    wrapper: block,
    load: async () => {
      const page = await pageDoc('ourteam');
      const settings = await settingsDoc();
      // The founder goes first and the rest keep their order.
      const list = [...(await listTeam())].sort((a, b) => Number(!!b.founder) - Number(!!a.founder));
      const team = [];
      for (const m of list) team.push(await teamDoc(m._sys.filename));
      return { page, team, meta: seo(page, settings.siteName) };
    },
  },
  clients: {
    wrapper: block,
    load: async () => {
      const clients = await clientsDoc();
      const settings = await settingsDoc();
      return { clients, meta: seo(clients, settings.siteName) };
    },
  },
  workshops: {
    wrapper: block,
    load: async () => {
      const page = await pageDoc('workshops');
      const settings = await settingsDoc();
      const presenters = [];
      for (const m of (await listTeam()).filter((m) => m.workshopRole)) presenters.push(await teamDoc(m._sys.filename));
      return { page, presenters, meta: seo(page, settings.siteName) };
    },
  },
  videos: {
    wrapper: block,
    load: async () => {
      const page = await pageDoc('videos');
      const settings = await settingsDoc();
      return { page, meta: seo(page, settings.siteName) };
    },
  },
  contact: {
    wrapper: block,
    load: async () => {
      const page = await pageDoc('contact-8');
      const settings = await settingsDoc();
      return { page, settings, meta: seo(page, settings.siteName) };
    },
  },
  /** credits, submissions */
  simple: {
    wrapper: block,
    load: async (p: Params) => {
      const page = await pageDoc(p.name!);
      const settings = await settingsDoc();
      return { page, meta: seo(page, settings.siteName) };
    },
  },
  /** privacy, terms (drafts) */
  legal: {
    wrapper: block,
    load: async (p: Params) => {
      const page = await pageDoc(p.name!);
      const settings = await settingsDoc();
      return { page, meta: seo(page, settings.siteName) };
    },
  },
  blog: {
    wrapper: block,
    load: async () => {
      const page = await pageDoc('blog');
      const settings = await settingsDoc();
      const posts = [];
      for (const p of await listPosts()) posts.push(await postDoc(p._sys.filename));
      return { page, posts, meta: seo(page, settings.siteName) };
    },
  },
  post: {
    wrapper: block,
    load: async (p: Params) => {
      const post = await postDoc(p.slug!);
      // Blog posts are titled "<post> | EPmusic Blog"; without a seo description the first sentence of the post.
      const meta = pageMeta({
        seo: post.seo, name: post.title, brand: 'EPmusic Blog', description: bodyText(post.body),
        image: post.heroImage, imageAlt: post.heroImageAlt,
      });
      return { post, meta };
    },
  },

  // ---- Pages driven by Site settings
  'thank-you': {
    wrapper: block,
    load: async () => {
      // New wording, needing client approval (DECISIONS.md, [A-13]). Used for any box left empty in Site settings.
      const DEFAULT_TEXT = {
        heading: 'Thank you for your order',
        body: 'Your payment is complete. We are sending your order details and download links to the email address you gave us.',
        helpLine: 'Questions about your order? Use the contact details at the top of this page.',
      };
      const settings = await settingsDoc();
      const ty = (settings.thankYou ?? {}) as Record<string, string | null | undefined>;
      const text = { heading: ty.heading || DEFAULT_TEXT.heading, body: ty.body || DEFAULT_TEXT.body, helpLine: ty.helpLine || DEFAULT_TEXT.helpLine };
      return { settings, text, meta: pageMeta({ name: text.heading, description: text.body, brand: settings.siteName }) };
    },
  },
  'not-found': {
    wrapper: block,
    load: async () => {
      const DEFAULT_TEXT = {
        heading: 'Page not found',
        body: 'Sorry, we could not find the page you were looking for. You can try one of these pages instead.',
      };
      const settings = await settingsDoc();
      const nf = (settings.notFound ?? {}) as Record<string, string | null | undefined>;
      const text = { heading: nf.heading || DEFAULT_TEXT.heading, body: nf.body || DEFAULT_TEXT.body };
      return { settings, text, meta: pageMeta({ name: text.heading, description: text.body, brand: settings.siteName }) };
    },
  },
  // A-19: unlisted /report page (content/pages/report.json). Noindex; the title and description come from the page document.
  report: {
    wrapper: block,
    load: async () => {
      const page = await pageDoc('report');
      const settings = await settingsDoc();
      return { page, meta: pageMeta({ seo: page.seo, name: page.heading, description: page.intro, brand: settings.siteName }) };
    },
  },
  // A-20: unlisted /manage/ page (content/pages/manage.json). Noindex; the title and description come from the page document.
  manage: {
    wrapper: block,
    load: async () => {
      const page = await pageDoc('manage');
      const settings = await settingsDoc();
      return { page, meta: pageMeta({ seo: page.seo, name: page.heading, description: page.intro, brand: settings.siteName }) };
    },
  },
  // A-26: the cart page (/cart) and the single purchase form page (/checkout). Both read Site settings only (the
  // optional `cart` object, defaults in src/lib/cart-text.ts) and the product documents for the display data. noindex.
  cart: {
    wrapper: block,
    load: async () => {
      const settings = await settingsDoc();
      const text = cartPageText(settings.cart as Record<string, string | null> | null);
      const { display } = await cartCatalogue(settings);
      return { settings, text, display, meta: pageMeta({ name: text.cartHeading, brand: settings.siteName }) };
    },
  },
  checkout: {
    wrapper: block,
    load: async () => {
      const settings = await settingsDoc();
      const text = cartPageText(settings.cart as Record<string, string | null> | null);
      const { display } = await cartCatalogue(settings);
      return { settings, text, display, meta: pageMeta({ name: text.checkoutHeading, brand: settings.siteName }) };
    },
  },
  'invoice-request': {
    wrapper: block,
    load: async () => {
      const settings = await settingsDoc();
      const iw = (settings.invoiceRequest ?? undefined) as Record<string, string | number | boolean | null> | undefined;
      // C-19: the page's own heading (default: Elisa's "Request an invoice if you'd like to pay by bank transfer"); the
      // shorter ui.requestInvoiceLabel is the buy panel's link text only.
      const heading = invoiceWording(iw, 'heading');
      const products = (await listProducts())
        .filter((p) => p.available !== false)
        .map((p) => ({ sku: p._sys.filename, name: p.name, kind: p.kind }));
      return { settings, heading, products, meta: pageMeta({ name: heading, description: iw?.intro as string | undefined, brand: settings.siteName }) };
    },
  },
} satisfies Record<string, IslandDef>;

export type IslandName = keyof typeof defs;

/** Load a region's props (pages use this when they need the data themselves, e.g. for the title). */
export const loadIsland = (name: IslandName, params: Record<string, string | number> = {}): Promise<Props> =>
  (defs[name] as IslandDef).load(Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])));
