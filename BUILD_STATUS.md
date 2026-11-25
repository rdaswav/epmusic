# Build status

<!-- HAND-OFF REPORT: /build writes the latest report here, replacing the previous one. -->
**State:** Tracks A and C are built and tested on emulation. Nothing more can run without a human: Track S waits for the design choice, C-11 and S-04 wait for accounts.
**Last report:** 2026-11-24, `/build` run 1

**Done this run:** A-04 to A-17 (A-17 added: responsive images), C-01 to C-10. Every page of the current site is rebuilt on the neutral wireframe theme with click-to-edit Tina islands, the full Stripe commerce flow runs end to end on emulation, and the QA gate passed:
- Unit 372, purchase-path integration 47, browser 548 (stable across 4 runs), copy check 930 strings / 0 off-golden, coverage 0 missing, links 0 broken, 33 old URLs resolve.
- 38 pages × 390/768/1280: no overflow, no console errors, no axe violations, persona rules met. Lighthouse mobile 99–100 in all four categories on four routes.

**Blocked:** none. (No task failed or was marked BLOCKED.)

**Human packs still needed (and what each unlocks):**
- **H2-01 design direction** → S-01 to S-03 (skin), then S-04 preview. *The only thing between the build and a client preview, besides accounts.*
- **H1-01 Cloudflare** → S-04 preview deploy, C-11; also replace the D1 placeholder id, create the R2 bucket, set up Cloudflare Access for `/api/admin/*` (checklist in F-build-plan §6).
- **H1-02 Stripe (test mode)** → C-11. Webhook events to subscribe: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `charge.refunded`, `invoice.paid`, `invoice.voided`, `invoice.marked_uncollectible`.
- **H1-03 TinaCloud** → S-04 (`/admin` on the preview) and live-site editing (only verified in local mode so far).
- **H1-04 Resend + Kit (+ Turnstile keys)** → C-11, real emails, mailing-list signup (footer form stays switched off until the Kit form ID is set).
- **H1-05 Wix export** → C-11 with the real package files (every product's `files` list is empty today, so buyers would get only the licence PDF).
- **H1-06 repo move** → nothing blocked (default: stay until launch).

**Open decisions and the default in use:**
- H2-02 licence options → standard + performance count + signature line + extra-licence number + $50 perusal credit; extra licences amend only when the school matches, otherwise standalone plus a warning to the owner. Package licences print the Additional Licence product's 16 conditions (packages have none of their own): the client should confirm.
- H2-03 wording fixes → none; copy verbatim, "(INSERT NUMBER)" printed as is (`licence.fillInsertNumber` switches it on).
- H2-04 privacy and terms → DRAFT pages at `/privacy` and `/terms`, noindex, unlinked, with bracketed gaps for the client.
- H2-06 sample licence PDF, invoice and emails → `samples/` (licence PDFs, buyer and owner emails).
- New wording awaiting client approval (all editable in Tina, listed in DECISIONS.md): checkout labels, emails, invoice-request form, thank-you, 404, enquiry-form error, a few UI labels.
- For a human to finish: pair 6 home-gallery captions and 2 workshop captions with photos; supply the two blog-post PDFs (audition form, rehearsal schedule); song-sample audio files (titles only today).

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

## Track S: Skin (the only track that needs the design decision)

- [x] S-01 AUTO (skin-builder) needs: A-16, H2-01: `src/themes/familiar.css` and tokens (teal palette, Fraunces / Jost / Oswald self-hosted), switch `theme.css` to it, site chrome (header with wordmark block, utility row, nav, footer) and the page title band
- [x] S-02 AUTO (skin-builder, two agents on separate files) needs: S-01: page by page structure to match `mockups/chosen/` (home, musicals, show pages, buy, product, team, reviews, workshops, contact, blog and the rest) using existing verbatim content only; no cart, no new copy. Old note: (Show Finder: filter on the existing `data-*` attributes; Front Office: comparison table; Storybook: chapter layout; others: none)
- [ ] S-03 AUTO (qa-verifier) needs: S-02: screenshot comparison against the chosen mockup, contrast, responsive, persona rules
- [ ] S-04 AUTO (orchestrator) needs: S-03, H1-01, H1-03: deploy preview URL; `/admin` loads on it
- [ ] S-05 DECISION needs: S-04: client approves the preview. No default

## Track L: Launch

- [ ] L-01 AUTO (orchestrator) needs: S-05, C-11, H2-04: pre-flight (DNS zone staged in Cloudflare, SPF and DKIM, redirects, sitemap, privacy and terms linked, live-mode configuration ready)

---

## H. Human packs (done in parallel; none of these block Tracks A or C)

### H1: Accounts (one sitting; unlocks real-service checks and previews)
- [ ] H1-01 HUMAN: Cloudflare account in the client's name, you added as member, API token for Workers, R2, D1, KV and DNS set as `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. detect: `npx wrangler whoami` succeeds
- [ ] H1-02 HUMAN: Stripe account in the client's name. Test mode only for now: `STRIPE_TEST_SECRET_KEY`, `STRIPE_TEST_WEBHOOK_SECRET`. detect: authenticated call to `/v1/balance` returns 200
- [ ] H1-03 HUMAN: TinaCloud Free account in the client's name, project connected to the repo, you as the second user: `PUBLIC_TINA_CLIENT_ID`, `TINA_TOKEN`. detect: both set and a cloud `tinacms build` passes
- [ ] H1-04 HUMAN: Resend account (sending domain verified later) and Kit account: `RESEND_API_KEY`, Kit form ID. detect: both set
- [ ] H1-05 HUMAN: Wix exports into `private/wix-export/` (git-ignored): product files for all 11 products, orders CSV, contacts CSV. detect: directory holds the product files
- [ ] H1-06 HUMAN: move the repo to the client's GitHub organisation with you as admin. default: stay where it is until launch. detect: `origin` is under the client's organisation

### H2: Decisions (the build runs on the defaults meanwhile)
- [x] H2-01 DECISION: design direction. **Chosen by the client (2026-11-25): Option A, "Familiar, refined"**, the full-site design canvas https://claude.ai/artifact/L4NiDMhh4vFXYicYHqzFoc (prototype link `#play-2b55a72cf26f`). Source files copied to `mockups/chosen/`
- [ ] H2-02 DECISION: licence options. default: standard + performance count + signature + extra-licence number + perusal credit (all stored as settings, so changing them is an edit). Extra-licence default (C-07): an amended licence is issued only when the quoted licence's school name matches the buyer's school (case, spacing and punctuation ignored); otherwise a standalone licence is issued and Elisa is warned in the owner email
- [ ] H2-03 DECISION: wording fixes (out-of-date "four musicals", "coming soon", "(INSERT NUMBER)"). default: none; all copy stays verbatim and the client edits afterwards in the editor
- [ ] H2-04 DECISION: privacy policy and terms-of-sale text (new copy). default: DRAFT pages exist but are not linked. Must be approved before L-01
- [ ] H2-05 DECISION: launch window. Needed only at launch
- [ ] H2-06 DECISION: client approves the sample licence PDF and invoice layout. default: the standard layout in `samples/`. needs: C-05

### H3: Launch (only after Tracks A, C and S are done)
- [ ] H3-01 HUMAN: Stripe identity, bank and ABN completed; live keys set
- [ ] H3-02 HUMAN: change nameservers at Crazy Domains to Cloudflare
- [ ] H3-03 HUMAN: one real purchase and refund on the live site
- [ ] H3-04 HUMAN: editor walkthrough with the client; one-page guide delivered
- [ ] H3-05 HUMAN: client imports the offline mailing list into Kit
- [ ] H3-06 HUMAN: client says go
- [ ] H3-07 HUMAN: cancel the Wix plan two weeks after launch
