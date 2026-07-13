# Deliverable B — SEO Checklist

**Project:** EPmusic redesign. Applies to the retemplated Wix site. Items reference defects catalogued in `phase1/content-inventory.md` §8.

## Titles & meta descriptions

- [ ] **Title pattern per page type** (≤ 60 chars, brand last):
  - Home: `Primary School Musicals Australia | EPmusic`
  - Musical detail: `{Show Title} – Primary School Musical | EPmusic`
  - Shop: `Buy Primary School Musicals & Packages | EPmusic`
  - Product: `{Product Name} | EPmusic` (Wix Stores default is acceptable)
  - Content pages: `{Page Name} | EPmusic` with a descriptive page name ("Reviews from Australian Schools", not "reviews")
  - Blog post: `{Post Title} | EPmusic Blog`
- [ ] Fix the duplicate title on `/contact-8` (currently reuses the shop title — Phase 1 flag #9).
- [ ] **Meta description**: unique, 140–160 chars, includes price point and audience where honest (e.g. "Complete musical packages from $200 with scripts, tracks and performance licence. Royalty-free."). Existing descriptions are good raw material; keep client wording wherever it already fits.
- [ ] Fill the **11 empty product-page meta descriptions** (flag #11) — pattern: first sentence of the product's own verbatim description.

## Heading hierarchy

- [ ] Exactly **one H1 per page**, containing the page's primary phrase (show title on detail pages). Fixes flag #12 (currently fact-panel labels like "Ages"/"Cost" are H1s and multiple H1s exist per page).
- [ ] H2 for major sections (Synopsis, Musical Numbers, What's Included, Reviews), H3 within; never skip levels; never choose a heading tag for its font size — style with CSS.
- [ ] Fact-panel labels become `<dt>`/`<dd>` (definition list), not headings.

## Images & alt text

- [ ] **Alt convention:** describe content + context, ≤ 125 chars: `"Students of {school} performing {show} — {scene description}"`; posters: `"{Show Title} poster artwork"`; headshots: `"{Name}, {role} at EPmusic"`.
- [ ] Eliminate filename alts ("IMG_3063.jpg"), generic alts ("Primary School Musicals" ×6), and missing alts on shop thumbnails and the Talent Show poster (flag #13).
- [ ] Decorative images get `alt=""`.
- [ ] Serve responsive sizes (`srcset`/Wix image API), lazy-load below-fold, explicit `width`/`height` to prevent CLS.

## Structured data (schema.org, JSON-LD)

- [ ] **Organization / LocalBusiness** (site-wide, home): name EPmusic, `foundingDate: 2017`, `email`, `telephone: +61 414 697 761`, `areaServed: AU`, `sameAs` (Instagram, Facebook, YouTube). LocalBusiness only if the client is comfortable exposing a locality (Melbourne, VIC); otherwise plain `Organization`.
- [ ] **Product** on each musical detail page and Wix product page: `name`, `description` (verbatim synopsis first paragraph), `image` (poster), `offers { price, priceCurrency: AUD, availability: InStock }`. Wix Stores already emits Product JSON-LD on `/product-page/*` — verify, don't duplicate.
- [ ] **Review / AggregateRating** only if reviews are displayed with the product *and* are genuine customer reviews (they are) — mark up individual `Review` objects with `author` on musical detail pages; skip aggregateRating (no numeric ratings exist; do not invent).
- [ ] **NOT Event**: EPmusic sells licences/packages, not ticketed performances — Product is the correct type. (Schools' own performances are events, but they're not on this site.)
- [ ] **BreadcrumbList** on musical detail + product pages.
- [ ] **Article** on blog posts (`headline`, `datePublished`, `dateModified`, `author`).
- [ ] **FAQPage** only if a real FAQ section is built from existing licensing copy — flag for client approval since copy is frozen.

## Mobile-first & Core Web Vitals

- [ ] Design/build mobile-first (persona: "sometimes on mobile"); test at 360px width.
- [ ] **LCP < 2.5s**: hero image preloaded, compressed (AVIF/WebP via Wix), no carousel as LCP element; self-hosted WOFF2 fonts with `font-display: swap`.
- [ ] **CLS < 0.1**: reserve space for images/embeds; no late-loading banners above content.
- [ ] **INP < 200ms**: YouTube embeds behind click-to-load facades (7 embeds on `/videos` currently); audio players native `<audio>`, not third-party widgets where Wix allows.
- [ ] Minimise Wix app add-ons per page (each injects JS); remove the members Log In button if the client confirms member accounts are unused.
- [ ] Verify with PageSpeed Insights on `/`, `/musicals`, one detail page, one product page after launch.

## Internal linking

- [ ] Every musical card links to its detail page; every detail page links to: its buy/product page, `/workshops`, `/reviews` (contextual), and back to `/musicals`.
- [ ] Homepage links to all five musical detail pages with descriptive anchor text (show titles — already the pattern; keep).
- [ ] Blog posts keep existing contextual links (they're good: posts ↔ musical pages ↔ each other); add a "Related musical" card to each post template.
- [ ] Reviews page links each testimonial's show mention to that show's page.
- [ ] De-fragment the workshops → contact link (flag #16: one sentence currently split into five links); one clear link/CTA instead.
- [ ] Footer: Videos, Our Clients, Submissions, Credits (removes non-buyer pages from top nav without orphaning them).
- [ ] Add `/credits` to the sitemap (flag #10); ensure all 5 blog posts render server-side in the blog index.

## URL structure

- [ ] Keep existing URLs live — rankings and inbound links (e.g. Weekly Advertiser, Catholic Voice articles) point at them. **Do not break `/itsajungleoutthere` etc.**
- [ ] If Wix allows per-page 301s (it does: SEO settings → URL redirect manager), optionally normalise: `/musicals/its-a-jungle-out-there` style slugs, `/contact-8` → `/contact`; every change requires a 301 and updated internal links. Treat as nice-to-have, not launch-blocking.
- [ ] No new URL without a hyphenated, lowercase, ≤ 5-word slug.
- [ ] Canonicals: Wix emits self-canonicals; verify product pages don't canonicalise to variants.

## Housekeeping

- [ ] Google Search Console + Bing Webmaster verified; submit sitemap index.
- [ ] Google Business Profile consistency check (phone/email match site) if client has one.
- [ ] 404 page with nav + enquiry path.
- [ ] `robots.txt`: ensure Wix isn't blocking `/product-page/`.
