# Decisions log

Judgement calls made during the build (one line each), plus copy flags for the client.

## Build decisions

- [A-01] Package manager is pnpm, not npm: npm's resolver crashes on a TinaCMS peer dependency (react-final-form wants React <=18); pnpm installs it with a warning, as in Tina's own Astro starter.
- [A-01] Pinned Astro 6.4.8 with @astrojs/cloudflare 13.7.0 (the combination Tina's Astro starter is tested on), not Astro 7 / adapter 14, which need Vite 8 while @tinacms/cli uses Vite 7.
- [A-01] `pnpm build` picks Tina's mode itself: local mode (content read from the repo, no cloud) until PUBLIC_TINA_CLIENT_ID and TINA_TOKEN exist, then cloud mode.
- [A-01] The Cloudflare adapter enables Astro sessions on a KV binding named SESSION. Its namespace ID must be pinned in wrangler.jsonc when the Cloudflare account exists (H1-01), or editor-triggered redeploys fail.
- [A-01] Placeholder home page renders the site name from Tina settings; replaced in A-12.
- [A-02] Prices live only on `products` entries. A musical references its package and choreography products, so cards, show pages, the buy page and checkout can never disagree.
- [A-02] File names match today's URLs: `content/musicals/itsajungleoutthere.md` -> `/itsajungleoutthere`, `content/products/<slug>.md` -> `/product-page/<slug>`, `content/pages/<name>.json` -> `/<name>` (home -> `/`). No redirects needed for these.
- [A-02] The musical's sorting values are a field group named `compare` (`roles`, `minutes`, `season`); `filter` is reserved by Tina's query layer.
- [A-02] Menu labels default to the current site's ("about", "musicals", "our team", ...) so no wording changes; they are editable in Site settings.
- [A-02] Licence and invoice defaults set in Site settings per H2-02: performance count (up to 6), extra licence by number, perusal credit, 18-month validity; not GST-registered, so documents are titled "Invoice".
- [A-02] Trust-strip lines are an editable list in Site settings, empty until content migration fills it.
- [A-03] Golden copy frozen from the rendered live site: 33 URLs, 1,847 text blocks. A private member-profile URL in the sitemap (/members-area/...) was excluded.
- [A-03] Corrected my A-02 transcription of the royalty note to the live text ("*EPmusic is royalty free!...", no space after the asterisk). The audit extraction had inserted the space.
- [A-03] Allowlisted "Success! Message received.": the live home-page form's success message, present in the page source but hidden until a form is sent, so the rendered crawl cannot see it.
- [A-05] Products are created with the musicals in A-05 (not A-06) because musicals reference their products and C-01 needs them.
- [A-05] Jungle and When I Grow Up trailers: chose the first YouTube embed on each page (the Wix player one, widgetid=1); the second embed (wmode=transparent) is unplaced. Owner to confirm.
- [A-05] The Christmas Story hero is the stage photo `Christmasproduction.png`; no other show page has a production photo, so those omit heroImage.
- [A-05] `purchaseNote` holds the two shared buy-button lines joined by a blank line (per spec). `check:copy` reads front matter line by line and flags these 11 values, though each line is in golden. Needs a checker fix, not an allowlist entry.
- [A-05] Not placed in a field (kept out of content): Prize review school line "St John's Bundaberg, Queensland"; Talent Show "Coming Soon!"; the "*If you would like to order a physical..." line under the product buy buttons.
- [A-05/A-07] Asset path convention, so content can point at files before they are downloaded: images `/uploads/<Wix media file name>` (e.g. `/uploads/04d64a_e76c7d7d127b4cf88fc1609db0edb8a9~mv2.jpeg`), PDFs `/uploads/files/<file name from the /_files/ugd/ URL>`.
- [A-05] Fixed the copy checker: it read only top-level front-matter fields and only the first string of each, so nested content (facts, songs, inclusions, reviews) went unchecked. It now parses YAML fully and checks multi-line text paragraph by paragraph: 487 strings verified.
- [A-05] Trailer and preview video IDs confirmed against YouTube's own titles: Jungle trailer PDRdRy0yKnQ, When I Grow Up trailer LfQOkOwtEy8, The Prize xDxx-8CAUl0, The Talent Show 7h53RuExlhI; choreography previews -8m2Jo1R5_4 (Jungle) and FjncbCnqhW0 (When I Grow Up), stored in a new optional field `choreography.youtubeId`. Videos page: PrJhxq82N2g = "IT scene" clip, IrDC8x8iDCQ = "Now or Never".
- [A-05] Added The Prize review's school line and the ring-bound script note under every product's buy button (both on the live pages; the agent had missed them).
- [A-05] Kept "Coming Soon!" wording on The Talent Show page as-is (verbatim rule) and listed it with the other audit issues in Site settings > Wording to review, which the editor shows and the site does not.
- [A-04] tokens.css declares colour and font tokens with empty values (`--color-bg:;`) and the theme file, imported after it, sets them; a missing theme value therefore fails the contrast/coverage test rather than silently falling back.
- [A-04] Wireframe greys: border #8c8c8c (3.3:1 on white), link is #1a1a1a (same as text, distinguished by underline); only success (#1a7f37) and error (#c62828) carry hue.
- [A-04] Skip link text "Skip to content" is a UI string hard-coded in Base.astro (not site copy); revisit if the client wants it editable.
- [A-04] Layout primitives take optional custom properties (`--stack-gap`, `--cluster-gap`, `--grid-gap`) for per-use spacing; `.grid-auto` uses `minmax(min(18rem,100%),1fr)` so it collapses to one column at 360px. The utility for tabular numbers is `.tabular`.
- [A-04] `p` has `max-width: var(--measure)` globally; body uses `overflow-x: clip` as a guard against horizontal scroll.
- [process] Sub-agent worktrees are created from `main`, which lacks the build until the branch is merged. Every brief now starts by fast-forwarding the worktree to the working branch.
- [process] Verification uses the deterministic check scripts (build, test, check:copy, check:links, e2e), run by the orchestrator directly; `qa-verifier` is dispatched for the QA tasks that need judgement (A-08, A-16, C-10, S-03).
- [C-01] Catalogue price is the product `price` (AUD dollars, incl. GST) times 100 rounded to integer cents; `musical` reference paths ("content/musicals/x.md") become slugs. Duplicate-sku check exists but cannot trigger from the filesystem (sku = file name).
- [C-01] `src/generated/` is git-ignored; `pnpm build` regenerates it first, and tests read content directly via `buildCatalogue()` (the generated file is only compared if present).
- [C-01] D1 helpers declare a minimal structural `D1Database` type in `src/lib/db.ts` because `@cloudflare/workers-types` is not installed; the real binding satisfies it. Swap for the global type if workers-types is added.
- [C-01] Orders store `performance_details` (one nullable text for dates and venue) rather than two columns; the `datesAndVenue` setting decides whether it is collected.
- [C-01] Licence numbers come from a `licence_counters(year, last)` table via one atomic upsert-RETURNING (EP-YYYY-NNNN, 4-digit padded); gaps are possible if an insert later fails, duplicates are not.
- [C-01] DB tests use wrangler's `getPlatformProxy({ persist: false })` (in-memory Miniflare D1) and apply the migration SQL directly; no new devDependency.
- [C-01] `markOrderPaid` only moves `pending`/`failed` orders, so a replayed event cannot regress a `fulfilled` order; it returns false when nothing changed.
- [C-01] `promo_credits` columns: `earned_order_id`, `redeemed_order_id`, with a CHECK that redeemed order and time are set together.
- [C-02] Bindings and secrets are read with `import { env } from 'cloudflare:workers'` in `src/pages/api/checkout.ts` (Astro 6 / adapter 13 removed `locals.runtime`); logic lives in `src/lib/checkout-handler.ts`, which takes `env` and an optional fetch so tests need no Worker runtime.
- [C-02] New checkout UI strings (custom field labels, "No GST has been charged.", "Tax Invoice", "ABN") are in the exported `CHECKOUT_TEXT` constant in `src/lib/checkout.ts`, to be moved to settings later; they are not site copy.
- [C-02] Pending orders store empty strings for `customer_email` and `school_name` (both are NOT NULL; the webhook fills them), so no 0002 migration was needed; `createPendingOrder` gained an optional `id` so the order id can be put in Stripe metadata first.
- [C-02] `cancel_url` is always `/product-page/<sku>` built from the validated sku, ignoring the Referer header (no open-redirect surface; the page exists for every sku).
- [C-02] ABN is shown as an invoice custom field (name "ABN") so the footer stays exactly "No GST has been charged."; the GST-registered case sets the description "Tax Invoice" and no footer.
- [C-02] A package with `performances` below the included count is treated as the included count (the package covers it); `performanceCount: false` makes the endpoint ignore `performances` (package = included, licence = 1).
- [C-02] The licence-number custom field appears only for the licence sku when no number was supplied and `extraLicenceByNumber` is true; the dates and venue field only for package and licence skus when `datesAndVenue` is true (so at most 3 fields).
- [C-02] If the pending-order insert fails after Stripe created the session, the error is logged and the customer still goes to Checkout (the webhook, C-03, can rebuild the order from session metadata) rather than blocking a payment.
- [C-02] Stripe client is created per request with `Stripe.createFetchHttpClient()` and `maxNetworkRetries: 1`; the live-key guard returns 500 before any Stripe call.
- [A-06] Team files are `content/team/*.md` and posts `content/posts/*.md` because `tina/collections/people.ts` sets `format: 'md'` for both; the brief said `.json` for team. Schema kept.
- [A-06] Page files carry `_template` (home, listing, simple, workshops, videos, contact). Tina's union resolver reads it to pick the template, so it is required; `check:copy` reports it as wording (see the blocker in the A-06 report).
- [A-06] Reviews: 14 files from the golden reviews page (Phase 1 §3.12 counts 13; the Wyana O'Keeffe Talent Show review is in golden but not in Phase 1). Each `order` follows the page; `featured` is false on all because the golden home page shows no reviews.
- [A-06] A review's `musical` holds the parenthetical the live page prints after the quote (e.g. "(When I Grow Up)"). Shows named only inside the quote text are left empty.
- [A-06] Joined multi-paragraph reviews with a blank line inside the `quote` string (M Chadwick's review, 6 paragraphs).
- [A-06] Team: Elisa is `founder: true` (principal writer, shown as the writer on home and show pages); `fullName` from the credits page; `workshopRole` from the workshops page; `shortBio` empty (no separate short bio on the live site).
- [A-06] Laura's role is "Choreographer" as printed under her name on the golden team page (Phase 1 flag 21 says it is missing).
- [A-06] Clients are one file `content/clients/ourclients.json` (singleton: create and delete disabled in the schema); 64 schools in golden order.
- [A-06] Posts: `date` and `updated` come from the golden post pages; `heroImage` is the thumbnail shown in that post's blog-listing card (alt = the card's live alt), except The Christmas Story. The auditions post's caption is in `heroCaption`, attached to its listing thumbnail (the golden page does not say which image it belongs to).
- [A-06] Post bodies are generated from the golden blocks; the "Musical Audition Form Template .pdf / Download PDF" button (auditions and how-to posts) is not placed: no file name in golden.
- [A-06] Home: hero heading "Primary School Musicals" and hero image (alt drafted: the live alt is empty); the about, workshops, pricing and "Why should…" blocks are `sections`; "Check us out" is `musicalsHeading`. No home-page reviews or price line exist in golden, so `reviewsHeading` and `heroPriceLine` are empty.
- [A-06] Trust strip: three lines, each copied verbatim from golden (royalty line, the writers line, the clients line).
- [A-06] Settings: social links filled from the golden footer links; `business.abn` and `mailingList.kitFormId` left empty (not in golden / developer-managed).
- [A-06] Workshops: three photo captions are in `photos` without an image; the golden page does not say which photo each caption belongs to, so the image paths need a human to pair them.
- [A-06 follow-up] Checker: keys starting with `_` (Tina's `_template`, `_sys`) are not copy; `scripts/lib/copy.mjs` `isExcludedKey` skips them, with a unit test.
- [A-06 follow-up] Schema, optional fields only: home `gallery` (image, imageAlt, caption); simple template `image`/`imageAlt`, `listItems` (bulleted list), `closing`; contact `formLabels` (name, school, email, subject, message, submit); posts `downloads` (label, file). No existing field renamed or removed.
- [A-06 follow-up] Home gallery: six captions stored with no image, because golden's image list does not say which photo each caption belongs to.
- [A-06 follow-up] Posts: the two "Download PDF" buttons keep their visible text; `file` is empty because golden has no `/_files/ugd/` link for either (A-07 to find the PDFs).
- [A-07] Post PDFs not found: the live auditions and how-to post HTML contains the button labels, sizes and icons but no `_files/ugd` or other file URL (the link is not in the served HTML), so `downloads[].file` stays empty for "Musical Audition Form Template .pdf" and "Rehearsal Schedule Example .pdf". A human needs to supply the files or the links.
- [A-07] Audio: no song sample or other audio file is referenced in content or golden (`musicSamples` is empty in every musical), so no audio was downloaded.
- [A-07] Downloads: images are fetched at `/v1/fit/w_2400,h_2400,q_90` first, with the plain original URL as fallback; PDFs as is. Paid package files are not downloaded.
- [A-07] Candidate photos used only for pairing were fetched to a scratch folder and are not in `public/uploads/`; only paired photos are committed.
- [A-06 follow-up] Submissions: the bulleted list is `listItems`, the sentence after it is `closing`; the photo is `image`.
- [A-06 follow-up] Elisa's `shortBio` stays empty.
- [A-06] Image alts drafted (not in golden): home hero, team headshots use the live alts, clients photo (live alt is a file name "IMG_5105.jpg", replaced with a description per the Deliverable B convention).
- [C-03] Event claims have a state (`processing`/`done`, migration 0002): `claimEvent` is one atomic INSERT ... ON CONFLICT; a `processing` claim older than 120 s may be taken over, so a Worker killed mid-handler (e.g. CPU limit during PDF work) cannot leave an event stuck as "duplicate" forever. `markEventProcessed` is kept and writes `done`.
- [C-03] A delivery that finds the event claimed but not finished gets 409 (Stripe retries later), not 200 duplicate, so a failure in the first delivery can never lose the event; only `done` events get 200 `{received:true, duplicate:true}`.
- [C-03] Per-order fulfilment lease (`orders.fulfil_lock_until`, 120 s): two different events for one order never run steps at once; the loser releases its claim and gets 409.
- [C-03] Side-effect steps are recorded in `fulfilment_steps` and skipped when fulfilment is re-run after a later step failed; steps marked `repeatable` (e.g. PDF build) run every attempt; an order already `fulfilled` runs no steps again.
- [C-03] New column `orders.existing_licence_number` keeps the number a buyer gives for an additional licence even when it is not in `licences` (Wix-era numbers); such a licence gets `amends_licence_number` null, `musical_slug` '' and an `amend_target_unknown` log line.
- [C-03] Missing pending row: rebuilt from session metadata and the current catalogue with buildCheckout's item rules (no Stripe API call to list line items); `amount_total` still comes from the event. Sessions without our `sku`/`orderId` metadata (e.g. Dashboard Payment Links) are ignored with 200; a metadata sku missing from the catalogue returns 500 so Stripe retries.
- [C-03] `payment_status: no_payment_required` (a 100% promotion code) fulfils like `paid`; `async_payment_succeeded` fulfils only when the session says `paid`.
- [C-03] A verified event with `livemode: true` is refused with 500 (no DB access) unless `STRIPE_LIVE_ALLOWED` is "true", in addition to the test-key check; 500 keeps it retryable once live mode is configured.
- [C-03] An `invoice.paid` invoice belongs to a checkout when its order (from `metadata.orderId`) has a `cs_` session id; C-08 orders must use a non-`cs_` value in `stripe_session_id`. A checkout invoice id is stored once and never replaced; no order row means 200 `order_not_found` (session.completed stores `session.invoice` anyway).
- [C-03] Amount check compares Stripe's `amount_total` with the sum of the stored items' unit amounts (the catalogue prices at checkout); a mismatch is logged as `amount_mismatch` and Stripe's figure is recorded.
- [C-03] `charge.refunded` counts as full when `refunded` is true or `amount_refunded >= amount`; only paid/fulfilled orders move to refunded, matched on payment intent; partial refunds and unmatched charges are logged with 200.
- [C-03] Licence year is the UTC year at issue; `expires_at` = issue time + `validityMonths`, clamped to the month end; a licence-sku licence records the extra performances bought, not a running total (C-07 may change this).
- [C-03] Buyer-typed licence numbers are upper-cased with spaces/dashes collapsed to "-" before lookup; unrecognised text is kept (trimmed, 64 chars max) for the record.
- [C-03] Unit tests apply every migration in order via `tests/unit/helpers/d1.ts`; the C-01 catalogue test "matches the generated file when present" now skips when `src/generated/catalogue.json` is absent (it failed in a fresh checkout before `pnpm build`).

## Copy flags

See `phase1/content-inventory.md` §8 for the 23 flags found in the audit.

- [A-06] Reviews attribution typo "NEWBOUROUGH" (St Mary's, Newborough) kept; "Newborough" is correct on the clients list.
- [A-06] Team bio typo "euducator" (Elisa's bio) kept.
- [A-06] Videos page description typo "memborable" kept.
- [A-06] Workshops: meta description says "Melbourne Metropolitan area", body says "Victoria (Australia)"; kept both.
- [A-06] Contact page `<title>` reuses the shop page title (kept as seo.title).
- [A-06] Clients list has "St Mary's School, Newborough" and "St Mary's Primary School, Newborough", and two St John's Lutheran entries; all kept.
- [A-06] Reviews page: the Loreto review's attribution reads "PRODUCTION DIRECTOR/" with a trailing slash, and the Wyana O'Keeffe attribution is "WYANA O'KEEFFE/ PRODUCTION DIRECTOR/"; kept.
- [A-06] Submissions list items are stored as plain lines, not bullets: the simple template has no list field and the checker reads JSON strings line by line.
- [A-06] Copy flag, human must pair images: the home gallery's six captions and the workshops' three captions have no image paths, because golden does not say which photo belongs to each caption.
- [A-07] Copy flag, image pairing (done by eye from the golden candidate photos, the captions unchanged): home gallery "It's A Jungle Out There King Raja on Throne" paired with a tiger-costume performer seated on a throne; "It's A Jungle Out There Frog Jai" paired with the frog character (the live alt already names the frog). Left empty: the gallery's "When I Grow Up" caption and the three "When I Grow Up ... Character" captions (Rachel, Ashley, Sheldon), because no photo shows which child plays which character. Workshops: "St Luke's ... cast of 'It's A Jungle Out There'" paired with a jungle-costume cast photo with an adult at the centre (the school and Elisa are not verifiable from the image). Left empty: "Year 4 students of Port Melbourne Primary School" (candidate: a group photo with Elisa in an EPmusic sweatshirt) and "St Simon's Rowville ... choreography workshop" (two choreography-session photos fit; neither is confidently the St Simon's one). Owner to confirm the pairings.
- [A-06] Home page: "Check us out" line says "four" musicals with "a fifth one coming soon" (already in Site settings > Wording to review).
