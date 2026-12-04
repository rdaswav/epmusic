# Build status

<!-- HAND-OFF REPORT: /build writes the latest report here, replacing the previous one. -->
**State:** the preview is LIVE at https://epmusic.rahouldas.workers.dev (noindex), built from GitHub `main`. Done on it and proven by hand in test mode: pay, licence PDF, buyer and owner emails, invoice, refund, the client report channel (`/report` to a GitHub issue). Product files are in R2 (every `files` list checked), song samples play from the public `epmusic-samples` bucket, perusal scripts deliver automatically, and the licence PDF follows the client's template. Every task that can run without a human is done.
**Last report:** 2026-11-27, `/build` run 8. Done this run: the client administration centre. C-16 (email-code sign-in, Files and Orders API, delivery straight from the bucket listing), A-20 (the unlisted `/manage/` page: Files, Orders, recent changes) and A-21 (a Home view with tiles to the editor, Files, Orders, Sent reports, the report form, Stripe and Kit, plus a read-only Sent reports list). Also: the licence from the client's template (C-15), automated perusal delivery (C-14), song samples from a public bucket, home and workshop photos paired with their captions, the blank licence link on every musical page, the client report channel (C-13, A-19, proven with a real report).
**Blocked:** none failed. Nothing is runnable without a person: C-11 is now unblocked in principle but its remaining steps are by hand (Stripe's checkout page cannot be driven by a script); S-05 is a DECISION with no default; L-01 needs S-05, C-11 and H2-04.
**C-11 steps left, by hand with the Stripe test card 4242 4242 4242 4242 (Claude then checks each result from the database and R2):**
1. One test purchase of each of the five packages and each of the four choreography products; open every link in the buyer email (a link should download; the file name with an apostrophe in It's A Jungle Out There is the one to watch).
2. One perusal purchase (choose The Talent Show), check the PDF link and the credit code.
3. One purchase with four performances: the licence says FOUR and FOUR TIMES.
4. Claude then runs the expired-link, tampered-link and refunded-order checks and the webhook replay on the real Worker.
**Human packs still needed (and what each unlocks):**
- **C-11 test purchases (above)** -> downloads proven, then L-01.
- **Perusal PDFs for The Prize, It's A Jungle Out There and The Christmas Story**: upload to `products/perusal-scripts-1/` as `<Musical title> - Perusal Script.pdf`, tell Claude, and they join the buy-page list.
- **S-05 client review of the preview** -> L-01. Send Elisa the preview link and her guide (it includes eleven acceptance tests).
- **H2-02, H2-03, H2-04, H2-06, H2-07 (Elisa)**: licence options, new wording (now also the perusal choice label, the perusal sentence, 17 song titles and the licence template wording), privacy and terms drafts, sample licence PDF and emails, cart and mockup wording. Defaults are in use meanwhile.
- **H4-01, H4-02, H4-04**: caption pairing, two PDFs, founding year and logo.
- **Before launch**: a verified Resend sending domain, Cloudflare Access for the admin resend route, a custom address for the song samples (the r2.dev address is rate-limited), decide who owns the Cloudflare account, add Elisa as a TinaCloud user, mark a known-good version with a tag, delete the root-level copies and `audio-samples/` from the private bucket, optional: Stripe Adaptive Pricing off.
**Cloudflare notes:** the account is under the user's own email, not the client's; `wrangler deploy` cannot run from the Claude session, so all deploys come from Workers Builds on pushes to `main`. Migrations (0005, 0006) are applied to the live database by hand before a merge that needs them.
**Previous report (run 2):** 2026-11-25. 
**Done this run:** H2-01 recorded (client chose Option A; source in `mockups/chosen/`), S-01 theme, fonts, header, footer and page title band; S-02 every page restyled (home, musicals, five show pages, buy, product, team, reviews, workshops, contact, blog and post, clients, submissions, videos, credits, request-invoice, thank-you, 404, draft legal pages); S-03 verification.
- Unit 420, purchase-path integration 47, browser 658 (10 phone/desktop-only skips), copy check 930 strings / 0 off-golden, coverage 0 missing, 39 pages / 0 broken links, type check clean.
- 38 pages × 390/768/1280: no sideways scroll, no console errors, no axe violations, phone and email in the first viewport everywhere, Elisa in the first viewport on home and show pages. Lighthouse mobile: performance 96–100, accessibility 100, best practices 100, SEO 100 on `/`, `/musicals/`, `/the-prize/`, `/shopprimaryschoolmusicals/`.
- S-03 was done by the orchestrator (sweep, Lighthouse, side-by-side review of home, show and buy pages against the rendered mockup) rather than a separate qa-verifier run, because the QA agent cannot write scripts.

**Blocked:** none failed. S-04 and C-11 wait on human packs (below).

**Human packs still needed (and what each unlocks):**
- **H1-01 Cloudflare** → S-04 preview deploy, C-11; also the real D1 database id, R2 bucket, Access for `/api/admin/*` (checklist in F-build-plan §6).
- **H1-03 TinaCloud** → S-04 (`/admin` on the preview) and editing on the live site (verified in local mode only).
- **H1-02 Stripe (test mode)** → C-11. Webhook events: `checkout.session.completed`, `.async_payment_succeeded`, `.async_payment_failed`, `.expired`, `charge.refunded`, `invoice.paid`, `invoice.voided`, `invoice.marked_uncollectible`.
- **H1-04 Resend + Kit + Turnstile** → C-11, real emails, mailing-list signup (footer form is disabled until the Kit form ID is set), contact form.
- **H1-05 Wix export** → C-11 with the real package files (every product's `files` list is empty today).
- **H1-06 repo move** → nothing blocked.

**Open decisions and the default in use:**
- **From the chosen design (new):** (1) a shopping cart: the mockup shows one, the build checks out one product at a time; default none. (2) mockup-only wording such as "Buy a musical", "Read post →", the Clients statistics, "Elisa reads every message…": default not used, existing wording kept (list in DECISIONS.md `[S]`). (3) the mockup's home text "We currently have five exciting primary school musicals…" fixes the out-of-date "four… fifth one coming soon" line; part of H2-03, default unchanged.
- H2-02 licence options, H2-03 wording fixes, H2-04 privacy and terms (draft pages, unlinked), H2-06 sample licence PDF, emails and invoice-request wording: defaults as in the previous report; all new wording is flagged in DECISIONS.md.
- For a human to finish: pair 6 home-gallery captions and 2 workshop captions with photos; two blog-post PDFs; song-sample audio.

Legend: `AUTO` the loop runs it · `HUMAN` needs a person · `DECISION` a choice (most have a default the loop uses meanwhile) · `[x]` done · `BLOCKED: reason`

How the loop reads this file (`/build`, see `deliverables/F-build-plan.md` §5):
- `needs:` a task is runnable only when every listed task is ticked.
- `detect:` for HUMAN tasks, a check the loop runs itself at the start of each run; if it passes, the task is ticked without anyone saying so.
- `model:` dispatch that task's agent on this model instead of its usual one (used for security-sensitive work).
- `default:` for DECISION tasks, what the build uses until a human says otherwise. A decision with a default never blocks anything.
- Until Track S runs, all UI uses the neutral `wireframe` theme. No visual decision can arise before then.

---

## Track A: Core site (no human input needed)

- [x] A-01 AUTO (orchestrator) needs: none: scaffold Astro + `@astrojs/cloudflare` adapter + `@tinacms/astro` integration + `wrangler.jsonc` (`nodejs_compat`, pinned `SESSION` KV) + scripts (`build` = `tinacms build && astro build`, `check:copy`, `check:links`, `test`, `test:e2e`, `detect`) + `scripts/detect.mjs` + CI workflow file
- [x] A-02 AUTO (orchestrator) needs: A-01: `tina/config.ts` schema for musicals, reviews, team, clients, posts, pages, settings (field names fixed before content migration). `settings` holds licence options and feature flags so later choices are edits, not code
- [x] A-03 AUTO (content-migrator) needs: A-01: re-crawl the 33 URLs and freeze verbatim extracts into `golden/`
- [x] A-04 AUTO (component-builder) needs: A-01: neutral `wireframe` theme: semantic tokens in `src/styles/tokens.css`, `src/themes/wireframe.css` (system fonts, greys, plain spacing, no brand colour)
- [x] A-05 AUTO (content-migrator) needs: A-02, A-03: `content/musicals/` (5 entries: facts, synopsis, songs, inclusions, reviews, plus `compare` values `roles`, `minutes`, `season`) and `content/products/` (all 11 products, the sole source of prices)
- [x] A-06 AUTO (content-migrator) needs: A-02, A-03: reviews, team, clients, posts, page singletons, settings
- [x] A-07 AUTO (content-migrator) needs: A-03: download images, PDFs and audio from the Wix CDN into `public/uploads` with a manifest; draft alt text
- [x] A-08 AUTO (qa-verifier) needs: A-05, A-06: `check:copy` 100% against `golden/`
- [x] A-09 AUTO (component-builder) needs: A-04: header, utility strip, mobile nav behaviour, footer
- [x] A-10 AUTO (component-builder) needs: A-04: hero, founder card, trust bar, musical card (with `data-roles`, `data-minutes`, `data-season`), fact panel, buy panel, sticky mobile CTA
- [x] A-11 AUTO (component-builder) needs: A-04: testimonial, client list, video facade, audio list, enquiry form, blog card and article, breadcrumb
- [x] A-12 AUTO (page-assembler) needs: A-05, A-07, A-09, A-10: home, musicals, five show pages
- [x] A-13 AUTO (page-assembler) needs: A-06, A-07, A-09, A-11: buy, workshops, reviews (+ clients), team, videos, contact, submissions, credits, blog, posts, 404, DRAFT privacy and terms pages (unlinked)
- [x] A-14 AUTO (component-builder) needs: A-12, A-13: Tina islands wrapping every editable region, `primary` island per page; verify in `tinacms dev` local mode (edit a price and a review: island preview updates and the content file changes)
- [x] A-15 AUTO (seo-auditor) needs: A-12, A-13: titles and meta, JSON-LD, sitemap, `_redirects` for every old URL, alt-text audit
- [x] A-17 AUTO (component-builder) needs: A-13: responsive images: resized WebP/AVIF variants of every upload at build, `srcset`/`sizes` on every image (several posters are 7–9 MB PNGs)
- [x] A-18 AUTO (component-builder) needs: A-17: images that Elisa uploads in the editor (not in `public/uploads/manifest.json`) must get the same treatment as the migrated ones: WebP variants and width/height at build time, scanned from `public/uploads/`
- [x] A-16 AUTO (qa-verifier) needs: A-08, A-14, A-15, A-17: wireframe QA: 390/768/1280px with no horizontal scroll or console errors, axe, persona rules (price on every musical card; Elisa, phone and email in first viewport), links, old-URL sweep, Lighthouse 90+ on four routes

## Track C: Commerce (built and tested against local emulation; real services at C-11)

Emulation used until keys exist: wrangler/miniflare for D1, R2 and KV; Stripe SDK with mocked HTTP and correctly signed webhook fixtures; Resend mocked; Turnstile's public test keys; Tina local mode.

- [x] C-01 AUTO (worker-engineer) needs: A-05: D1 schema (orders, licence numbers, event idempotency); `catalogue.json` generated from content
- [x] C-02 AUTO (worker-engineer) needs: C-01: `/api/checkout` (custom fields: school, performances, optional dates and venue; extra-performance line item; `invoice_creation`; promotion codes)
- [x] C-03 AUTO (worker-engineer, model: opus) needs: C-01: webhook with signature check and idempotency
- [x] C-04 AUTO (worker-engineer, model: opus) needs: C-01: signed, expiring `/dl/` links from R2; resend endpoint behind Cloudflare Access
- [x] C-05 AUTO (worker-engineer) needs: C-01: licence PDF from current Performing Rights Licence conditions; options read from `settings` (default: standard + performance count + signature + extra-licence number). Writes a sample PDF to `samples/` for client review
- [x] C-06 AUTO (worker-engineer) needs: C-03, C-05: buyer email (links, licence, invoice) and owner notification
- [x] C-07 AUTO (worker-engineer) needs: C-03, C-05: perusal purchase issues a one-use $50 promotion code; extra licence issues an amended licence by licence number
- [x] C-08 AUTO (worker-engineer) needs: C-03: invoice-request flow (decided: included at launch): form, Stripe invoice by card or bank transfer, `invoice.paid` runs the same fulfilment
- [x] C-09 AUTO (worker-engineer) needs: A-11: contact form with Turnstile; Kit embed (placeholder form ID until H1-04)
- [x] C-10 AUTO (qa-verifier) needs: C-02, C-03, C-04, C-05, C-06, C-07, C-08, C-09: integration and e2e tests for every SKU on emulation; webhook replay; link expiry
- [ ] C-11 AUTO (worker-engineer, qa-verifier) needs: C-10, H1-01, H1-02, H1-04, H1-05: the same e2e against real Stripe test mode, Resend and R2 with the real package files; Stripe account in test mode only
- [x] C-12 AUTO (worker-engineer) needs: C-03: abandoned checkouts leave `pending` orders forever; subscribe the webhook to `checkout.session.expired` and mark them failed (found in the first paid test)
- [x] C-13 AUTO (worker-engineer) needs: C-03: `POST /api/report`: the client's report channel. Turnstile and the existing rate limit; fields type (design, wording, order, broken), message, page the report is about, optional name and one screenshot (png, jpg or webp, up to 3 MB, stored privately in R2 under `reports/<id>/`, linked from the issue by a signed link); browser size captured. Creates a GitHub issue on `rdaswav/epmusic` labelled `from-elisa` plus the type label, and emails the owner through Resend. The GitHub token is a Worker secret `GITHUB_ISSUES_TOKEN` (fine-grained, Issues write on this repo only); with it unset the report is still emailed and stored and the page says so. Tested on emulation with a mocked GitHub API. Never puts the token or an R2 key in an issue.
- [x] C-14 AUTO (worker-engineer) needs: C-13, H1-05: perusal scripts delivered automatically like the other products. The buyer chooses which musical at checkout (a dropdown of only the musicals that have a perusal PDF uploaded), pays the perusal price, and receives that musical's perusal PDF as a signed link plus the existing credit code in the buyer email. Mapping is a new optional product field (musical reference and file); files live under `products/perusal-scripts-1/`. Today only The Talent Show has a perusal PDF. default (open decision): one perusal covers one chosen musical
- [x] C-15 AUTO (worker-engineer) needs: C-14: the licence PDF follows the client's template `deliverables/licence-template/Performing Rights Licence Template.docx` (structure, fields, order, conditions wording) and the site's design (teal palette, the site's type, EPmusic wordmark). The conditions text moves into the licence product's content (editor-owned); the template's wording differs from the current conditions in places and needs the client's approval (H2-06).
- [x] C-16 AUTO (worker-engineer, model: opus) needs: C-15: the client's file and order administration, without a Cloudflare account. Sign-in by emailed six-digit code (Resend) for addresses in the Worker secret `ADMIN_EMAILS`, short-lived signed session cookie; APIs to list and manage product files (private bucket) and song samples (public bucket), chunked upload (multipart) up to several hundred MB, delete moves to `trash/`; orders list and resend links; product files delivered straight from the bucket listing so an upload is live immediately (no file lists to edit). Tested on emulation. Done: migration 0007, `SAMPLES` binding, secrets `ADMIN_EMAILS` and `ADMIN_SESSION_SECRET` (H1-09); API shapes in `deliverables/H-manage-api.md`.
- [x] A-20 AUTO (page-assembler) needs: C-16: unlisted, noindex `/manage/` pages (sign in, Files, Orders) on the existing components and tokens; plain wording for a non-technical client, flagged as new copy.
- [x] A-21 AUTO (page-assembler) needs: A-20: the admin hub: a Home view on `/manage/` with plain-language tiles (Edit the website, Files, Orders, Sent reports, Report a problem, Payments and refunds in Stripe, Mailing list in Kit, Help), and a read-only Sent reports list backed by one new read-only API route over the reports table. Links out, not rebuilt features.
- [x] A-22 AUTO (page-assembler) needs: A-21: client feedback round 1, package 1 (quick fixes from Elisa's review): home hero crop (heads cut off), circle photos for Elisa and Laura centred, heading font steadier (Jungle, buy, clients), submissions page green box position, show page sentence order above the green box, Elisa's face on the home hero links to Our team, "Included in package" label on the included performance count, order of the musicals (When I Grow Up, The Talent Show, It's A Jungle Out There, The Prize, The Christmas Story), remove the home sign-off "Warmest wishes" lines. Open questions to Elisa are in her Q&A sheet (2026-11-29).
- [x] A-23 AUTO (page-assembler) needs: A-22: client feedback round 1, package 2 (answers received 2026-11-29): founder cards stay on the musical pages and link to Our team, with Renata shown beside Elisa on It's A Jungle Out There; header "more" menu (blog, our clients, submissions, videos, credits; footer keeps them too); workshops photos corrected (St Luke's costume photo, St Simon's yellow-uniform photo, Port Melbourne red and blue); the St Joseph's Bombala (St Joey's) photo on The Christmas Story page under the description; home page: royalty-free strip and note replaced by three review quotes (Alana Finn, the grandmother, Jessica La Mari excerpt); the "pay directly via credit card or bank transfer" sentence removed from every product's purchase note.
- [x] C-17 AUTO (worker-engineer) needs: C-16: checkout questions on our own buy page before Stripe (school, contact person, contact email that receives the links, how they heard about us, dates and venue of performances, number of performances; all required except dates and venue), stored on the order, used on the licence, emails and invoice requests.
- [x] C-18 AUTO (worker-engineer) needs: C-17: perusal scripts as a buy option on each musical's page (and in the buy list) instead of the generic Perusal Scripts product; the Additional Performing Rights Licence product hidden from the buy page but kept as the extra-performance price and the home of the licence conditions; "need extra performances later" goes through the invoice request form with the licence number.
- [x] C-19 AUTO (worker-engineer) needs: C-18: the invoice request becomes bank transfer only (card choice removed), the choreography playlists are delivered to the buyer by email as a link (new optional playlist field on each choreography product), and the Prize choreography PDF's old link is replaced by the playlist.
- [x] A-27 AUTO (page-assembler) needs: A-25: client feedback round 2b (Elisa, 2026-11-30): the little fact tabs (ages, duration, featured roles, ensemble size, songs, cost) get clearly different colours; the home page opening strip is redone as ONE line of three: a quote carousel (selected quotes scrolling), the note "Our musicals have been performed by schools and theatre groups all over Australia, New Zealand and India!" and the royalties note.
- [x] A-25 AUTO (page-assembler) needs: C-19: client feedback round 2, quick fixes (Elisa, 2026-11-30): the second Port Melbourne photo back on the workshops page, Elisa's circle photo tighter on her face, the three workshop presenter photos link to Our team, home gallery captions relabelled with character names and musicals.
- [x] C-21 AUTO (worker-engineer) needs: C-20: the feedback loop's back end (see `deliverables/I-feedback-loop.md` section 3, pieces 1 to 4): the reporter's email on `/report`, the GitHub webhook with status emails, client-visible comments, and the manage API for status, decisions, replies and "What's changed". (DONE 2026-11-30: no migration; the reporter is the signed-in `/manage/` address; owner setup is L-02 and G-deploy-runbook section 10 "The feedback loop's GitHub webhook": secret `GITHUB_WEBHOOK_SECRET`, the webhook, Pull requests: read on the token, the `status:*` and `class:*` labels.)
- [x] C-22 AUTO (worker-engineer, page-assembler) needs: C-21, A-28: the report assistant in `/manage/` (`deliverables/I-feedback-loop.md` section 3, piece 8): `POST /api/manage/assistant/{chat,draft,submit}` (Workers AI over REST, shared `fileReport`), the Report assistant tile, menu item and view, tests (unit, e2e with axe), wording logged for approval. Owner request 2026-11-30.
- [x] H5-01 HUMAN: report assistant secrets (2026-12-04: both Worker secrets set, deploy live, a real chat and draft work; the model id is confirmed). Create a Cloudflare API token from the "Workers AI" template, then `npx wrangler secret put WORKERS_AI_TOKEN` and set `WORKERS_AI_ACCOUNT_ID` (see `G-deploy-runbook.md`). Until done the assistant says it is not available; the report form is unaffected. Then check the model id in `src/lib/manage-assistant.ts` still exists in Cloudflare's catalogue.
- [x] C-23 AUTO (worker-engineer) needs: C-22: invoice and receipt PDF in the licence's look (issue #35). Done and confirmed by Elisa (2026-12-04, after two changes: payment reference line, larger centred thank-you). Task closed by the owner. Not wired into any email yet; how the PDFs reach buyers is a separate decision (see DECISIONS.md [C-23]).
- [x] A-29 AUTO (page-assembler) needs: A-28: the `/manage/` Home view and menu grouped (Your website, Orders and payments, Support, Email) instead of one flat list of tiles; owner request 2026-11-30.
- [x] A-28 AUTO (page-assembler) needs: C-21, A-27: the feedback loop pages in `/manage/` (section 3, piece 5): status in plain words, "Look at the change", Looks good and Needs more work with a note, a reply box, a waiting count on Home, and a "What's changed" view.
- [ ] L-02 HUMAN + orchestrator (2026-11-30: steps 1 to 4 done and checked: all nine labels exist, the live webhook answers 401 to an unsigned call so the secret is set; step 5 changed: Cloudflare preview builds would not work (see DECISIONS.md [L-02]), previews now come from .github/workflows/preview.yml and need the GitHub secret CLOUDFLARE_API_TOKEN; step 6 branch protection still to do) needs: C-21: previews and merge rules (section 3, piece 6): in Cloudflare enable non-production branch builds with deploy command `npx wrangler versions upload`; in GitHub add the webhook (payload URL the site's `/api/github-webhook`, content type JSON, events Issues, Pull requests, Issue comments, the secret = the Worker secret `GITHUB_WEBHOOK_SECRET`), add Pull requests: read to the fine-grained token, protect `main` (require a pull request and the `build-and-test` check). Claude adds the workflow, the PR template and the updated `/triage`.
- [x] A-26 AUTO (page-assembler) needs: A-25, DECISION D-CART: buy flow redesign: musical pages only have a Buy button that goes to the buy page; the buy page lists products with poster pictures in their original shape (click opens the full-size poster) and an Add to cart button; a cart and a single purchase form page; no purchase form on musical pages.
- [x] C-20 AUTO (worker-engineer, model: opus) needs: A-25, DECISION D-CART: multi-item checkout: several products in one order and one Stripe session (and one invoice request), a licence per package, links and emails for every item, the checkout answers once per order with the number of performances per package.
- [ ] A-24 AUTO (component-builder) needs: A-23, H4-05: EPmusic circle logo above the hero title on the home page and the Google rating (4.9, with the review count and a link) on the home page.
- [ ] H4-05 HUMAN (2026-11-30: Google link https://maps.app.goo.gl/TkjURom64PswWVhf9 and 14 reviews supplied by the owner, so only the circle logo file is still missing): Elisa sends the circle logo file; the Google reviews link and the number of reviews (see the instructions in the email to Elisa).
- [x] H1-09 HUMAN (DETECTED 2026-11-29: the live sign-in no longer answers "not available", so both secrets are set) needs: C-16: set the Worker secret `ADMIN_EMAILS` (comma-separated: the owner and Elisa). The test email sender only delivers to the Resend account owner, so Elisa's sign-in code reaches her only after the sending domain is verified (H3 launch step); until then the owner signs in. Also set `ADMIN_SESSION_SECRET` (at least 32 bytes, `openssl rand -base64 48`) and apply migration `0007_admin_audit.sql` to the real database before C-16 deploys (C-16).
- [x] A-19 AUTO (page-assembler) needs: C-13, S-02: unlisted `/report` page (not in the menu, sitemap or search results; noindex) using the existing form components and tokens; new wording flagged in DECISIONS.md; phone and email in the first viewport like every page.

## Track S: Skin (the only track that needs the design decision)

- [x] S-01 AUTO (skin-builder) needs: A-16, H2-01: `src/themes/familiar.css` and tokens (teal palette, Fraunces / Jost / Oswald self-hosted), switch `theme.css` to it, site chrome (header with wordmark block, utility row, nav, footer) and the page title band
- [x] S-02 AUTO (skin-builder, two agents on separate files) needs: S-01: page by page structure to match `mockups/chosen/` (home, musicals, show pages, buy, product, team, reviews, workshops, contact, blog and the rest) using existing verbatim content only; no cart, no new copy. Old note: (Show Finder: filter on the existing `data-*` attributes; Front Office: comparison table; Storybook: chapter layout; others: none)
- [x] S-03 AUTO (qa-verifier) needs: S-02: screenshot comparison against the chosen mockup, contrast, responsive, persona rules
- [x] S-04 AUTO (orchestrator) needs: S-03, H1-01, H1-03, H1-07 (done so far: Cloudflare D1, R2, KV, Turnstile and secrets created, ids pinned): deploy preview URL; `/admin` loads on it
- [ ] S-05 DECISION needs: S-04: client approves the preview. No default

## Track L: Launch

- [ ] L-01 AUTO (orchestrator) needs: S-05, C-11, H2-04: pre-flight (DNS zone staged in Cloudflare, SPF and DKIM, redirects, sitemap, privacy and terms linked, live-mode configuration ready)

---

## Your checklist (human steps, in the order that gets the build moving fastest)

Tick the matching `H` line below when each is done. `detect:` checks tick H1 items on their own once the keys exist. Tell Claude "run /build" after each step and it picks up whatever is newly unblocked.

**Step 1: let the build be deployed (5 minutes)**
- [x] **H1-00** Ask Claude to open a pull request from the build branch into `main` and merge it. Cloudflare and TinaCloud both build from `main`, so nothing below works until the site is on it. Also set GitHub's default branch to `main` if it isn't.

**Step 2: accounts, in the client's name (one sitting, about an hour)** Do them in this order: each later one needs the one before.
- [x] **H1-01** Cloudflare: create the account (client's email), add yourself as a member, create an API token (Workers, R2, D1, KV, DNS edit) and give Claude `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` through the session's secret prompt, never in chat or the repo. *Unlocks: the preview link (S-04), C-11. Claude then creates the database, the file bucket and the Access rule for the resend page.*
- [x] **H1-07** Connect the Worker to GitHub so Cloudflare builds and deploys the site itself (Claude's session cannot upload the site files: see DECISIONS.md `[S-04]`). Dashboard → Workers & Pages → `epmusic` → Settings → Builds → Connect → GitHub repo `rdaswav/epmusic`, production branch `main`. Build command `pnpm install --frozen-lockfile && pnpm build`, deploy command `npx wrangler deploy`, root `/`. Build variables: `SITE_URL=https://epmusic.rahouldas.workers.dev`, `PUBLIC_TURNSTILE_SITE_KEY=0x4AAAAAAGT-VlKCpWWY0hmd`, `NODE_VERSION=22`; later also `PUBLIC_TINA_CLIENT_ID` and `TINA_TOKEN`. Then push a commit to `main` (Claude does this) to start the first build. *Unlocks: the preview link (S-04), and Elisa's saved edits going live on their own.*
- [x] **H1-03** TinaCloud (Free plan): create the project, connect the GitHub repo and the `main` branch, add yourself as a second user, give Claude `PUBLIC_TINA_CLIENT_ID` and `TINA_TOKEN`. *Unlocks: the editor on the live site (S-04).*
- [x] **H1-02** (DONE 2026-11-26: test key rolled, `STRIPE_SECRET_KEY` is a Worker Secret, webhook created, real test checkout verified) Stripe: create the account (client's name), stay in TEST mode, give Claude the test secret key and, after Claude creates the webhook endpoint on the preview, its signing secret. *Unlocks: C-11 real-payment test.*
- [x] **H1-04** (DONE 2026-11-26) Resend (email) account and API key, Kit (mailing list) account and its form ID, and a Cloudflare Turnstile widget (site key and secret). *Unlocks: real emails, the mailing-list signup, the contact form.*
- [x] **H1-05** (DONE 2026-11-27: all 9 products plus 2 perusal PDFs are in R2 under `products/`; checked against every `files` list) Product files from Wix: the real package files for all 11 products (scripts, tracks, backdrops, videos). Easiest route: once H1-01 is done, drag them into the R2 bucket in the Cloudflare dashboard under `products/<product name>/` and tell Claude the file names, so it can fill each product's file list. (The orders and contacts CSVs are optional; they only help a later import.) *Unlocks: buyers receive their real files.*
- [x] **H1-08** (DONE 2026-11-27: token set, test report became issue #12 and the owner email arrived; screenshot path still untested) GitHub fine-grained personal access token for the report channel: repository `rdaswav/epmusic` only, permission Issues: read and write, nothing else. Add it yourself in the Cloudflare dashboard as a **Secret** named `GITHUB_ISSUES_TOKEN` (Worker `epmusic` > Settings > Variables and Secrets; do it when no build is running). Claude cannot store it: the session's secret prompt only injects keys into Claude's own API calls and the value is never readable. Then send one test report from `/report` and tell Claude to check the issue appeared. If the labels `from-elisa`, `design`, `wording`, `order`, `broken` are not created automatically, create them on the repo. *Unlocks: reports from Elisa becoming GitHub issues.*
- [ ] **H1-06** Move the repo to the client's GitHub organisation. Optional; the default is to stay where it is until launch.

**Step 3: Elisa's reviews (can happen any time, not blocked by the accounts)**
- [ ] **H2-06** Review the sample licence PDFs and emails in `samples/`. Packages have no licence conditions of their own, so they print the 17 conditions from the "Additional Performing Rights Licence" product: confirm those are the right terms.
- [ ] **H2-02** Confirm the licence options (two performances included, up to 6, $35 each extra, school name must match to amend a licence, $50 perusal credit).
- [ ] **H2-04** Read and approve (or rewrite) the draft privacy and terms pages. Needed before launch, not before the preview.
- [ ] **H2-03** Approve the new wording listed in `DECISIONS.md`: checkout labels, emails, request-an-invoice form, thank-you page, 404 page, enquiry-form error. All editable in the editor afterwards.
- [ ] **H2-07** Decide on the two design leftovers: a shopping cart (default: none) and the mockup-only wording such as "Buy a musical" and the Clients statistics (default: not used).

**Step 4: content gaps (Elisa, or you in the editor)**
- [x] **H4-01** (DONE 2026-11-27, Claude paired them from the live Wix page markup; Elisa to confirm) Match the 6 home-gallery captions and 2 workshop captions to photos.
- [ ] **H4-02** Supply the two blog-post PDFs: the audition form and the rehearsal schedule example.
- [ ] **H4-03** Supply the song-sample audio (MP3) for the show pages; today they show titles only.
- [ ] **H4-04** (founding year 2017 confirmed and added 2026-11-30; logo file and blog photo descriptions still open) Confirm the founding year (2017) and supply a logo file if she has one, for search-engine data; check the redrafted blog photo descriptions.

**Step 5: launch (after Claude reports the preview and the real-service test pass)**
- [ ] **H3-01 to H3-07** as listed below. The client approving the preview (S-05) comes first.

## H. Human packs (done in parallel; none of these block Tracks A or C)

### H1: Accounts (one sitting; unlocks real-service checks and previews)
- [x] H1-00 HUMAN: approve Claude opening a pull request and merging the build branch into `main` (Cloudflare and TinaCloud build from `main`). detect: `main` contains `astro.config.mjs`
- [x] H1-01 HUMAN: Cloudflare account in the client's name, you added as member, API token for Workers, R2, D1, KV and DNS set as `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. detect: `npx wrangler whoami` succeeds
- [x] H1-07 HUMAN: Workers Builds: connect the `epmusic` Worker to the GitHub repo (production branch `main`; build `pnpm install --frozen-lockfile && pnpm build`; deploy `npx wrangler deploy`; variables `SITE_URL`, `PUBLIC_TURNSTILE_SITE_KEY`, `NODE_VERSION=22`, later `PUBLIC_TINA_CLIENT_ID`, `TINA_TOKEN`). Needed because `wrangler deploy` cannot run from the Claude session. detect: the Worker has a Git build trigger
- [x] H1-02 HUMAN: Stripe account in the client's name. Test mode only for now: `STRIPE_TEST_SECRET_KEY`, `STRIPE_TEST_WEBHOOK_SECRET`. detect: authenticated call to `/v1/balance` returns 200
- [x] H1-03 HUMAN: TinaCloud Free account in the client's name, project connected to the repo, you as the second user: `PUBLIC_TINA_CLIENT_ID`, `TINA_TOKEN`. detect: both set and a cloud `tinacms build` passes
- [x] H1-04 HUMAN (DONE 2026-11-26: Kit free plan, form 10248205, signup tested; Resend key, EMAIL_FROM and OWNER_EMAIL set as Worker secrets; Turnstile widget created): Resend account (sending domain verified later) and Kit account: `RESEND_API_KEY`, Kit form ID. detect: both set
- [x] H1-05 HUMAN (DONE 2026-11-27): Wix exports: product files for all 11 products (recommended: upload into the R2 bucket under `products/<product>/` after H1-01 and send Claude the file names; alternative: `private/wix-export/`, git-ignored), orders CSV and contacts CSV (optional). detect: directory holds the product files, or R2 lists them
- [ ] H1-10 HUMAN (WAITING 2026-11-30): add the Resend sending-domain DNS records where the domain's DNS is actually served, which is Wix today (nameservers ns8/ns9.wixdns.net), in Wix > Domains > Manage DNS records; records added at Crazy Domains have no effect until the nameservers move to Cloudflare at launch (H3-02), when the same records go into the Cloudflare DNS instead. Then click Verify in Resend, set the Worker secret `EMAIL_FROM` to an address on the verified domain, and confirm Elisa's address is in `ADMIN_EMAILS`. Until then only the owner receives sign-in codes and emails. Unlocks: real buyer emails, Elisa's `/manage/` sign-in.
- [x] H1-11 (DONE 2026-11-30) Stripe: card unticked in Settings > Billing > Invoice template. Still to prove with one test-mode invoice (no pay button) in C-11.
- [ ] H4-06 HUMAN: Elisa rebuilds the Prize choreography PDF (it still links to an old network share) and uploads it to `products/the-prize-choreography-video/` before launch; the playlist link is already delivered in the buyer email.
- [ ] H1-06 HUMAN: move the repo to the client's GitHub organisation with you as admin. default: stay where it is until launch. detect: `origin` is under the client's organisation

### H2: Decisions (the build runs on the defaults meanwhile)
- [x] H2-01 DECISION: design direction. **Chosen by the client (2026-11-25): Option A, "Familiar, refined"**, the full-site design canvas https://claude.ai/artifact/L4NiDMhh4vFXYicYHqzFoc (prototype link `#play-2b55a72cf26f`). Source files copied to `mockups/chosen/`
- [ ] H2-02 DECISION: licence options. default: standard + performance count + signature + extra-licence number + perusal credit (all stored as settings, so changing them is an edit). Extra-licence default (C-07): an amended licence is issued only when the quoted licence's school name matches the buyer's school (case, spacing and punctuation ignored); otherwise a standalone licence is issued and Elisa is warned in the owner email
- [ ] H2-03 DECISION: wording fixes (out-of-date "four musicals", "coming soon", "(INSERT NUMBER)"). default: none; all copy stays verbatim and the client edits afterwards in the editor
- [ ] H2-04 DECISION: privacy policy and terms-of-sale text (new copy). default: DRAFT pages exist but are not linked. Must be approved before L-01
- [ ] H2-05 DECISION: launch window. Needed only at launch
- [ ] H2-07 DECISION: design leftovers from the chosen mockup: a shopping cart (default none) and mockup-only wording (default not used). See DECISIONS.md `[S]`
- [ ] H2-06 DECISION: client approves the sample licence PDF and invoice layout. default: the standard layout in `samples/`. needs: C-05

### H4: Content gaps (client or you; none block the build)
- [x] H4-01 HUMAN (DONE 2026-11-27, paired from the live page markup): pair 6 home-gallery captions and 2 workshop captions with photos
- [ ] H4-02 HUMAN: supply the audition-form and rehearsal-schedule PDFs for the two blog posts
- [x] H4-03 HUMAN (DONE 2026-11-27): song samples are in the public bucket `epmusic-samples` and every listed song plays; 29 further clips were matched to songs and added to the lists (new titles, from the client's file names, are flagged for Elisa's approval). Duplicate clips in the bucket are not used (see DECISIONS.md).
- [ ] H4-04 HUMAN: confirm founding year 2017, supply a logo if one exists, check the redrafted blog photo descriptions

### H3: Launch (only after Tracks A, C and S are done)
- [ ] H3-01 HUMAN: Stripe identity, bank and ABN completed; live keys set
- [ ] H3-02 HUMAN: change nameservers at Crazy Domains to Cloudflare
- [ ] H3-03 HUMAN: one real purchase and refund on the live site
- [ ] H3-04 HUMAN: editor walkthrough with the client; one-page guide delivered
- [ ] H3-05 HUMAN: client imports the offline mailing list into Kit
- [ ] H3-06 HUMAN: client says go
- [ ] H3-07 HUMAN: cancel the Wix plan two weeks after launch
