# Deliverable D — Build Handoff Spec

> ⚠️ **Platform sections superseded (23 Nov 2026).** The client is leaving Wix. §1 (tech stack), the Wix-specific notes in §3–4, and the "no CMS migration / no new payment provider" items in §6 are on hold pending the platform decision in [`E-platform-options.md`](E-platform-options.md). The content-to-component mapping (§3) and the interaction specs (§4) still apply. **Do not start a build from this document until it is revised.**

**Audience:** the coding agent that will build the chosen direction from Deliverable C.
**Inputs you must read first:** `phase1/content-inventory.md` (the only source of copy — use it verbatim), `deliverables/A-design-system-spec.md` (tokens + components), the chosen mockup in `mockups/`.
**Golden rule:** you are re-skinning and restructuring, **not rewriting**. Every heading, paragraph, testimonial, price and label comes character-for-character from Phase 1. If copy seems wrong (see Phase 1 §8 flags), leave it and log it — the client decides.

---

## 1. Recommended tech stack

**Primary recommendation: rebuild inside Wix (Wix Editor/Studio templates restyled to the design tokens).**
Justification: the client keeps Wix Stores checkout, Wix forms, the Wix Blog and their domain/DNS, so building the new design as Wix pages avoids any platform migration, keeps the shop working untouched, and lets a non-technical owner continue editing — the redesign ships as new page layouts + theme settings only.

**Fallback (only if the client accepts a split architecture): Astro static site on Cloudflare Pages/Netlify for content pages, keeping `/product-page/*`, cart and checkout on Wix under the existing domain via subdomain (e.g. `shop.epmusic.com.au`).**
Justification: Astro emits zero-JS static HTML that trivially hits Core Web Vitals and encodes the design system as components, but it introduces DNS work, a cross-domain cart hop and a second thing to maintain — do not choose this without explicit client sign-off, since the brief says keep Wix unless justified.

Everything below is written to be implementable either way (components map to Wix sections or Astro components 1:1).

---

## 2. Global elements (every page)

| Element | Spec |
|---|---|
| Utility strip | Left: "Australian primary school musicals — since 2017" (derived trust line, approved pattern from mockups). Right: `Call us on +61 414 697 761` (`tel:+61414697761`) · `Email us at epmusicmail@gmail.com` (`mailto:`). Always visible ≥ md; on mobile collapses to phone + email icons **with visible text labels**. |
| Header | Logo (existing asset, alt "EPmusic Primary School Musicals Logo"); nav: Our Musicals `/musicals`, Pricing & Buy `/shopprimaryschoolmusicals`, Workshops `/workshops`, Reviews `/reviews`, Our Team `/ourteam`, Blog `/blog`, Contact `/contact-8` (styled as button). Sticky. |
| Mobile nav | Hamburger (labelled "Menu") → full-screen overlay, same 7 items + phone/email. Focus-trapped, `Esc`/close button dismisses, `aria-expanded` on the toggle. |
| Footer | 3 zones: (1) contact block — verbatim "Email us at epmusicmail@gmail.com / Call us on +61 414 697 761", social links labelled Instagram · Facebook · YouTube (existing URLs from current site footer); (2) secondary nav: Videos, Our Clients, Submissions, Credits; (3) mailing list — verbatim "Join our mailing list and never miss out on an update or special offer!", input placeholder `Email Address`, button `Subscribe Now`, wired to the existing Wix contacts/marketing list; (4) "Copyright © EPmusic". |
| Search & Log In | Drop from header unless client confirms members area is used (Phase 1 shows a Wix "Log In" button + search of unclear value). Ask before removing permanently. |

## 3. Page-by-page content → component mapping

Copy references are to `phase1/content-inventory.md` section numbers. **All quoted copy verbatim.**

### 3.1 Home `/` (Phase 1 §3.1)
1. **Hero**: H1 `Primary School Musicals`; lead = first sentence(s) of the "about." block ("EPmusic - Primary School Musicals is an Australian company… with school performances in mind."); CTA → `/musicals`; price anchor "Complete packages $200–$250 · We do NOT charge royalties" (facts derived from §3.8 prices + verbatim royalty line). Background: existing hero cast photo.
2. **Founder card**: Elisa headshot + "Principal writer/composer" + "Elisa" + bio sentences from §3.10 ("Elisa is an accomplished composer, pianist and educator." + optional 2013/2017 sentence). Links to `/ourteam`.
3. **Trust bar**: since-2017 (from §3.10 bio), 60+ schools AU/NZ/India (from §3.14), royalty-free (verbatim §3.3 cost line).
4. **Musical cards ×5** — data table below (§3.3–3.7). Order: Jungle, WIGU, Prize, Talent Show, Christmas (client may reorder).
5. **About section**: remaining "about." copy verbatim (Why should your primary school put on a musical? / Workshops and Support / Pricing / Check us out paragraphs), collapsed behind an in-page anchor or shown in full — do not trim words within paragraphs. ⚠ The "four exciting primary school musicals… fifth one coming soon" sentence is factually stale (flag #1): include it unchanged unless the client supplies new copy; surface the flag in your build notes.
6. **Testimonial spotlight ×3**: use Jessica La Mari, Alana Finn, Jessica Pound quotes (verbatim, attributed) → link to `/reviews`.
7. **Workshops teaser**: first paragraph of §3.13 verbatim + photo + link.
8. **Enquiry section**: verbatim "contact." block: "Email us at epmusicmail@gmail.com / Call us on +61 414 697 761 / Or use the contact form below:" + form (see §5).

### 3.2 Musical card data (used on Home + `/musicals`)

| Show | Ages | Duration | Featured roles | Songs | Price | Hook (verbatim source) | Link |
|---|---|---|---|---|---|---|---|
| It's A Jungle Out There | 8-12 years (lead cast) | 80 minutes (approx.) | 25 (flexible) | 13 | $250 | "a funny and powerful musical with an anti-bullying message" (meta) | `/itsajungleoutthere` |
| When I Grow Up | 8-12 years (lead cast) | 60 mins (approx.) | 31 (flexible) | 11 | $250 | "the story of a young girl searching to find her place in the world" (meta) | `/whenigrowup` |
| The Prize | 8-12 years (lead cast) | 65 mins (approx.) | 25 (flexible) | 10 | $250 | "Journey with Map, Zip and the villagers of Silvercliff on their quest to find 'The Prize'." (meta) | `/the-prize` |
| The Talent Show | 8-12 years (lead cast) | 60 mins (70 mins with optional material) | 29 (flexible) | 11 | $250 | "Themes: Anxiety · Self-acceptance · Courage · Friendship" (§3.6) | `/the-talent-show` |
| The Christmas Story | 8-12 years (lead cast) | 60 mins (approx.) | 30 (flexible) | 11 | $200 | "ties all your favourite Christmas carol classics into three heart-warming tales" (meta) | `/christmasmusical` |

### 3.3 `/musicals` (Phase 1 §3.2)
Heading `musicals.` (or restyled "Our Musicals" — heading *labels* may be recased/expanded as navigation labels, body copy may not change). Grid of the five full musical cards (§3.2 data). Keep "Click on the poster for details" as helper text if the client wants continuity.

### 3.4 Musical detail ×5 (Phase 1 §3.3–3.7) — one template
Section order (matches mockup 2's detail page):
1. Breadcrumb `Our Musicals → {Title}`.
2. H1 = show title; sub-line = meta-description first sentence.
3. **Fact panel** as `<dl>`: Ages / Duration / Featured Roles / Ensemble Size / Songs / Cost — values verbatim per §3.3–3.7 (note The Prize uses "Feature Roles" on the current site; render the label consistently as "Featured Roles" only with client sign-off — it's flagged copy).
4. **Buy panel** (sticky ≥ lg; sticky bottom bar < md): price, verbatim inclusions list, primary button `Buy musical` → the show's existing `/product-page/...` URL (§5 table in Phase 1), secondary `Ask a question first` → contact. Verbatim royalty line. Verbatim physical-script line with `let us know` → `/contact-8`.
5. Synopsis (verbatim, all paragraphs incl. Moral).
6. Script sample(s): link(s) to existing PDF URLs.
7. Musical numbers list (verbatim).
8. Music samples: audio players (re-embed Wix audio or hosted MP3 snippets — confirm source files with client).
9. Choreography video upsell (verbatim section; Buy video → product page). ⚠ Talent Show: copy says "will soon be available" while the product exists — build the button anyway pointing at the live product, log the copy flag.
10. Reviews (verbatim audience/staff + student quotes for that show).
11. Trailer embed (YouTube facade; IDs in Phase 1 §9).
12. Back link to `/musicals`.

### 3.5 `/shopprimaryschoolmusicals` (Phase 1 §3.8)
Heading `buy.`/"Pricing & Buy"; helper line verbatim "Click on the item to find out exactly what is included". Product cards: 11 items, names + prices verbatim, linking to existing `/product-page/*` (unchanged Wix Stores). Keep currency-conversion disclaimer verbatim. Add per-card poster/product thumbnails **with alt text** per SEO checklist.

### 3.6 `/product-page/*` (×11)
Do not rebuild. Wix Stores pages restyled via theme only (fonts/colours/buttons from tokens). Fill meta descriptions (SEO checklist). All descriptions/licence conditions stay verbatim — including the "(INSERT NUMBER)" placeholder unless the client corrects it (flag #7).

### 3.7 `/ourteam` (§3.10), `/workshops` (§3.13), `/reviews` (§3.12), `/ourclients` (§3.14), `/submissions` (§3.15), `/credits` (§3.16), `/videos` (§3.9), `/contact-8` (§3.11), `/blog` + posts (§3.17, §4)
- **Our Team**: person cards (photo, name, role caption, bio verbatim). Laura has no role caption in source — leave blank, log flag.
- **Workshops**: copy verbatim; consolidate the five fragmented contact links into one link on "Contact EPmusic" (approved by SEO checklist item; the *words* stay identical, only the anchor span changes). Presenter cards reuse person card.
- **Reviews**: testimonial grid, quotes + attributions verbatim; append "Schools we've worked with" section using the `/ourclients` list verbatim (keep `/ourclients` URL live: either as its own page or 301/anchor — decide with client; duplicates flagged #18 stay until client confirms).
- **Submissions / Credits**: simple prose pages, copy verbatim; footer-nav only.
- **Videos**: verbatim H2 titles; click-to-load YouTube facades.
- **Contact**: verbatim phone/email/social; form per §5; fix page `<title>` (flag #9).
- **Blog**: Wix Blog restyled; ensure all 5 posts listed; post bodies untouched.

## 4. Interactions & states (not obvious from static HTML)

| Interaction | Spec |
|---|---|
| Mobile nav | Hamburger toggles overlay; focus trap; `Esc` closes; body scroll locked while open. |
| Sticky header | Header condenses (logo shrinks) after 80px scroll; utility strip may scroll away on mobile but phone link persists in condensed header. |
| Musical card hover | Elevation raise (shadow token `hover`), 150ms; entire card clickable with a single `<a>` overlay; visible focus ring for keyboard. |
| Buy panel stickiness | ≥ lg: `position: sticky; top: header-height + 16px`. < md: fixed bottom bar with price + `Buy` + `Ask a question` appears after the fact panel scrolls out of view. |
| YouTube facade | Static thumbnail + play button; click/Enter injects the iframe (`youtube-nocookie.com` embed URL, same video ID). |
| Audio samples | Native `<audio controls preload="none">`; one playing at a time (pause others on play). |
| Enquiry form fields | Verbatim labels: `Name and name of school (if applicable)`, `Email (please check for accuracy)`, `Subject`, `Number of performances (if applicable)`, `Message`. Email required + format-validated; Name and Message required; inline error text in `feedback.error` colour; errors announced via `aria-live="polite"`. |
| Enquiry form destination | Submit to the existing Wix form/contact inbox (Wix Forms app bound to the site's contact list — same destination as today; **verify submissions arrive at epmusicmail@gmail.com before launch**). Success state: verbatim "Success! Message received." (home form) / "Thanks for submitting!" (contact page form). |
| Mailing list form | Wix email-marketing list (existing); success confirmation inline. |
| Smooth scroll | In-page anchors (home sections) smooth-scroll; disabled under `prefers-reduced-motion`. |
| 404 | Branded 404 with nav + phone/email + link to `/musicals`. |

## 5. Acceptance checklist (build is done when…)

- [ ] Every page's rendered copy diffs clean against Phase 1 verbatim text (except approved label recasing).
- [ ] All 5 musical cards show ages, duration, roles, songs and price with no click-through.
- [ ] Elisa (photo + name + role) visible in the first viewport of home and each musical detail page.
- [ ] Phone + email reachable from every page's header and footer; enquiry form works end-to-end (test submission received).
- [ ] All existing URLs respond 200 (or 301 to an approved target); `/product-page/*` checkout untouched and tested with a real add-to-cart.
- [ ] SEO checklist (Deliverable B) items all checked; Lighthouse ≥ 90 performance/accessibility/SEO on `/`, `/musicals`, one detail page (mobile emulation).
- [ ] Keyboard-only pass: nav, cards, facades, forms all operable; focus visible.

## 6. Out of scope (do not build)

- **No new payment provider** — checkout stays exactly as-is on Wix Stores (PayPal/whatever the client's current processor is; see Phase 1 §6 flag — even investigating the Square question is client-side, not build-side).
- **No CMS migration** — no move off Wix (the Astro fallback in §1 only with explicit client sign-off).
- **No content rewrites** — typos, stale counts and placeholders ship as-is unless the client hands over corrected copy; your job is to log them, not fix them.
- **No backend/admin build** — no databases, no custom form backends, no members area work.
- **No new photography/illustration** — existing Wix-hosted assets only (re-export at proper sizes).
- **Recommendation for later (not now):** fix flagged copy issues (Phase 1 §8), confirm Square/PayPal question, consider a real FAQ page from licence copy, professional email address on the domain.
