# Deliverable H: Sysadmin guide

**For:** the person who runs the back end of the EPmusic site. **Companion:** the client's day-to-day guide (a Claude Doc, shared separately; see section 11). **Related:** [`G-deploy-runbook.md`](G-deploy-runbook.md) (scripts, token permissions, secret rotation), [`F-build-plan.md`](F-build-plan.md), [`../CLAUDE.md`](../CLAUDE.md), [`../BUILD_STATUS.md`](../BUILD_STATUS.md), [`../DECISIONS.md`](../DECISIONS.md).

This guide is the map. It says what runs where, who owns each account, how a change reaches the site, and what to do when something breaks. The G runbook has the exact commands and is not repeated here.

## 1. What the system is

| Layer | What | Where it runs |
|---|---|---|
| Site | Astro 6 static pages, plus a Cloudflare Worker for `/api/*`, `/dl/*` and `/tina-island/*` | Cloudflare Workers (static assets through the `ASSETS` binding) |
| Editor | TinaCMS in cloud mode, at `/admin`. Content is files in `content/`, committed to GitHub | TinaCloud + GitHub |
| Payments | Stripe Checkout (hosted page). The Worker builds each Checkout Session from `catalogue.json`, never from request input | Stripe |
| Orders | D1 database `epmusic` (orders, licences, processed webhook events, fulfilment steps, invoice requests, rate limits) | Cloudflare D1 |
| Files | R2 bucket `epmusic-deliverables`, private. Files leave only through signed `/dl/<token>` links (30 days by default) | Cloudflare R2 |
| Sessions | KV namespace bound as `SESSION` | Cloudflare KV |
| Song samples | Public R2 bucket `epmusic-samples` (r2.dev address for now; custom domain at launch). Short MP3 clips only, never product files. A sample's URL goes in the musical's "Song samples" `file` field | Cloudflare R2 |
| Email | Resend (order emails, enquiries) | Resend |
| Mailing list | Kit form sign-up (`kitFormId` in Site settings) | Kit |
| Spam | Turnstile on the forms | Cloudflare |

Data flow for a sale: browser > `POST /api/checkout` > Stripe Checkout > Stripe sends `checkout.session.completed` to `/api/webhook` > the Worker verifies the signature, claims the event in `processed_events`, then runs the fulfilment steps (`licence-pdf`, `download-links`, `perusal-credit`, `buyer-email`, `owner-email`). Each step is recorded in `fulfilment_steps`, so a retry never repeats a finished step.

## 2. Accounts and who owns them

| Account | Used for | Owner today | Notes |
|---|---|---|---|
| GitHub `rdaswav/epmusic` | Code and content | You | Branch `main` is production. TinaCMS commits to it |
| Cloudflare | Worker, D1, R2, KV, Turnstile, DNS later | You (your email) | **Decide whether the client should own it before launch**, then add her as a member or transfer. Account id is in `.env.preview` and `wrangler.jsonc` ids are not secrets |
| TinaCloud | Editor sign-in and the content API | You | Add Elisa as a user before the editor walkthrough (H3-04) |
| Stripe | Payments, invoices, refunds | Client (test mode now) | Live keys only at H3-01 |
| Resend | Order emails | You | The test sender `onboarding@resend.dev` only delivers to the account owner. A verified sending domain is needed before launch |
| Kit | Mailing list | Client | Free plan, form id in Site settings |
| Registrar (Crazy Domains) | `epmusic.com.au` | Client | Nameservers move to Cloudflare at H3-02 |

## 3. How a change reaches the site

Content change: Elisa presses Save in `/admin`, TinaCloud commits to GitHub `main`, Cloudflare Workers Builds sees the commit, runs `pnpm build` and deploys. Allow a few minutes.

Code change: work on a branch, open a pull request, merge to `main`. The merge is the deploy. Branch builds are switched off in Workers Builds on purpose: a build for another branch can overwrite production settings.

Build commands: build `pnpm build`, deploy `npx wrangler deploy`. `pnpm build` runs the image pipeline (sharp WebP variants into `src/generated/image-sizes.json`) and, when `PUBLIC_TINA_CLIENT_ID` and `TINA_TOKEN` are set, a TinaCloud build.

### Build variables (Workers Builds > Settings > Build)

These are build-time only. Missing ones silently produce a wrong build, so check them first when a deploy looks odd.

| Variable | Why |
|---|---|
| `SITE_URL` | Canonical URLs, sitemap, Stripe `success_url`. A `*.workers.dev` value makes the build a **preview**: `robots.txt` disallows everything, every route sends `X-Robots-Tag: noindex, nofollow`, no sitemap |
| `PREVIEW_NOINDEX=1` | Forces preview mode. **Remove before go-live** |
| `PUBLIC_TINA_CLIENT_ID`, `TINA_TOKEN` | TinaCloud mode. Without them `/admin` does not work |
| `PUBLIC_TURNSTILE_SITE_KEY` | Public site key for the forms |

### Worker secrets (runtime)

Set as **Secrets** (Worker > Settings > Variables and Secrets), not plain text. A deploy deletes plain-text dashboard variables that are not in `wrangler.jsonc`; secrets survive.

`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `RESEND_API_KEY`, `TURNSTILE_SECRET_KEY`, `DOWNLOAD_SIGNING_KEY`, `SITE_URL`, `OWNER_EMAIL`, `EMAIL_FROM`. For the client administration (section 13): `ADMIN_EMAILS` and `ADMIN_SESSION_SECRET`. Optional: `GITHUB_ISSUES_TOKEN` (fine-grained, `rdaswav/epmusic` only: Issues read and write, and for the feedback loop Pull requests read; without it reports are emailed but not filed as issues), `GITHUB_WEBHOOK_SECRET` (C-21: the secret of the GitHub webhook that drives the status emails, section 12; without it the webhook answers 503), `DOWNLOAD_LINK_DAYS` (1 to 366, default 30), `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`.

Rules that cost real time before:

- **Never change a secret in the dashboard while a build is running.** A build that started earlier can overwrite it. Check Builds is idle first.
- Never paste a key into chat, an issue or a file in the repo. If it happens, roll it at the provider straight away.
- The preview is Stripe **test mode only**. Scripts and the Worker refuse a live key until `H3-01` is ticked.
- Rotation steps for each secret are in G section 10. Rotating `DOWNLOAD_SIGNING_KEY` kills every link already emailed.

## 4. Day-to-day tasks

### Look at orders

Stripe Dashboard > Payments is the first stop. For the database view, from the repo with a Cloudflare token in the environment:

```bash
export CLOUDFLARE_API_TOKEN=...  CLOUDFLARE_ACCOUNT_ID=...
npx wrangler d1 execute epmusic --remote --command \
  "select id, status, customer_email, school_name, amount_total, licence_number from orders order by rowid desc limit 20"
npx wrangler d1 execute epmusic --remote --command \
  "select licence_number, musical_slug, school_name, performances, issued_at, expires_at from licences order by issued_at desc limit 20"
npx wrangler d1 execute epmusic --remote --command \
  "select step, status, error from fulfilment_steps where order_id = '<order id>'"
```

Order status values: `pending` (checkout started), `paid`, `fulfilled`, `refunded`, `failed`. `amount_total` is in cents.

Carts (C-20): one order can hold up to 8 products. `items_json` lists them (see `deliverables/H-cart-api.md`); each package has its own row in `licences` (its own number and performances) and its PDF at `licences/<order id>/<licence number>.pdf`; `orders.licence_number` is only the first. Per-item steps appear in `fulfilment_steps` as `perusal-credit:<musical>` when a cart has several perusal scripts; the buyer and owner emails stay one each (`buyer-email`, `owner-email`).

### Resend download links

The simplest way is the Orders API of the client administration (section 13): `POST /api/manage/orders/<id>/resend`, after signing in with an emailed code (no Cloudflare account needed); the `/manage/` Orders page (task A-20) puts a button on it. The older route: `POST /api/admin/resend` re-issues links for an order. It needs a Cloudflare Access login and the handler checks the Access JWT itself, so it answers 401/403 until Access is set up (not yet: see section 8). There is no user interface for it. Until Access exists, a link problem is fixed by querying the order, then signing a new link through the Worker once Access is in place.

### Refunds

Refund in the Stripe Dashboard (Payments > the payment > Refund). Stripe sends `charge.refunded`; the Worker marks the order `refunded` and `/dl/` then answers 410 for that order. Partial refunds change nothing. Checked end to end on the preview (C-11). A cart is one payment, so a full refund refuses every link of every product in it; to refund one product of a cart, refund part of the payment in Stripe (nothing changes on the order) and handle that product by hand.

### Invoice requests

`/api/invoice-request` makes a **draft** Stripe invoice and emails the owner. It is sent only if Site settings > Invoice request form > Send straight away is on (off by default). Elisa reviews the draft in Stripe and presses Send.

### Change prices, licence options, email wording

All through the editor, never in code. Prices are on **Products and prices**; the Worker reads them from `catalogue.json`, generated at build from `content/products`. Licence options (performances included, maximum, validity) are in Site settings > Performing Rights Licence options.

### Where the licence wording lives

The automatic Performing Rights Licence PDF follows the client's template (`deliverables/licence-template/`). Its **conditions** are the client's wording and live in the editor, on the **Additional Performing Rights Licence** product (Products and prices > the licence product > Licence conditions), one row per condition, in the printed order. Every licence (package or extra) prints those rows, numbered. Never edit them in code. The same rows show on the licence product page.

Where the number of performances belongs, the rows hold two markers: `{PERFORMANCES}` (printed as "TWO performances" on a standard licence) and `{TIMES}` (printed as "TWICE"). Each licence prints the number of performances the buyer paid for: two gives TWO and TWICE, three gives THREE and THREE TIMES, and so on up to the maximum in Site settings. Leave the markers as they are when editing the wording around them. The product page shows the standard (included) count.

What the licence needs from Site settings:

- **Phone, email and social links > email**: printed as "Email address:" under "Licence issued by" (the same email the footer shows). The website line is the template's `www.epmusic.com.au`.
- **Business details > business name** (printed after "Licence issued by") and **ABN** (printed when filled in).
- **Performing Rights Licence options**: validity in months (the expiry date), performances included and the most selectable (the number words), "Let schools choose how many performances" (the "Performances licensed" line) and the signature image (printed above a signature line when chosen). "Fill in (INSERT NUMBER)" is obsolete and ignored.
- Dates and venue are what the buyer typed at checkout (when the option asks for them); otherwise the licence has two blank lines to write on. The labels that are not in the template (licence number, date of expiry, performances licensed, amends licence) are in `LICENCE_TEXT` in `src/lib/licence-pdf.ts`.

To see the result: `pnpm samples:licence` writes `samples/licence-*.pdf`.

### Add a musical or a product

Needs a developer: a `content/musicals/<slug>.md`, a matching product in `content/products`, a `musical` and `package` reference in each, images, and files uploaded to R2 under `products/<product>/`. Then `pnpm build` and the checks in section 7. Copy is verbatim: new wording comes from the client, never from Claude.

### Product files

Product files live in R2 (bucket `epmusic-deliverables`, private) at `products/<product>/<file name>`. Since C-16 a package or choreography product whose `files` list is empty (all nine today) delivers **whatever is directly in its folder at that moment**: an upload is live for the next buyer, a delete stops being served at once, with no content edit. Sub-folders, `trash/`, hidden names (starting `.` or `_`, `.DS_Store`, `Thumbs.db`, `desktop.ini`, names ending `~`) are never delivered. Buyers see the files in this order: names containing "script", then "sheet music", "rehearsal", "performance", "backdrop", "artwork", then the rest, each group in natural name order. A non-empty `files` list still overrides the folder (the old behaviour). Elisa uploads and deletes through the client administration (section 13); you can still use the dashboard, but then check the folder holds only buyer files. Keep the bucket private: `r2.dev` and custom domains must stay off, and `pnpm setup:cloudflare` warns if they are on.

**Perusal scripts (C-14).** The Perusal Scripts product is delivered automatically, one PDF per musical. Upload each PDF to R2 at `products/perusal-scripts-1/<Musical title> - Perusal Script.pdf`, then add a row to the product's "Perusal scripts" list (Products and prices > Perusal Scripts): the musical, and the file name exactly as uploaded. Upload first, then list it: a listed file that is not in R2 gives the buyer a link that answers 404. Only listed musicals appear in the buy panel's dropdown; a musical with no row cannot be bought, and if no row exists the product shows as unavailable. The build stops with a clear message for a musical that does not exist, an unsafe file name, or a musical or file listed twice. The buyer pays the perusal price (from the product, never from the page), gets that one PDF as a signed link (30 days, like other downloads) plus the credit code in the same email, and the owner email says which musical was chosen. The choice is stored on the order (`orders.perusal_musical`); `/api/admin/resend` re-issues the same link. Removing a row stops the link of older orders for that musical from working, and a new payment webhook for an order whose musical was un-listed fails (Stripe retries) until the row is restored. The product page still says the script is "sent to you within 24 hours": that is the client's existing wording and no longer matches (see DECISIONS.md, Copy flags); Elisa decides the new text.

## 5. Tests and checks

| Command | What it proves |
|---|---|
| `pnpm build` | Full build, image pipeline, content shape |
| `pnpm test` | Unit tests. Run one suite at a time: running several at once gives flaky failures |
| `INTEGRATION_REUSE_BUILD=1 pnpm test:integration` | Checkout, webhook, links, licences, forms, against a local Worker with mocked Stripe and Resend |
| `pnpm test:e2e` | Playwright on phone and desktop |
| `pnpm check:copy`, `check:coverage`, `check:links` | Verbatim copy against `golden/`, nothing missing, no broken links |
| `pnpm exec tsc --noEmit` | Types |
| `INTEGRATION_TARGET=real pnpm test:integration` | Same scenarios on real Stripe test mode and Resend (G section 8) |

## 6. Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| Deploy succeeded but canonical URLs, robots or sitemap are wrong | A build variable was missing. Fix the variable, retry the build |
| `/admin` will not load or sign in | `PUBLIC_TINA_CLIENT_ID` or `TINA_TOKEN` missing at build; or Elisa is not a TinaCloud user |
| Editor images show but load slowly or from `assets.tina.io` | The rewrite in `src/lib/tina-request.ts` maps those URLs to `/uploads/<file>`; check it still runs and the file is in `public/uploads` |
| Payment succeeded but the order is stuck at `paid` | Look at `fulfilment_steps` for the failing step. Stripe retries the webhook; the finished steps are not repeated |
| Webhook shows failed deliveries in Stripe | Wrong `STRIPE_WEBHOOK_SECRET` (re-run `pnpm setup:stripe --rotate`) or the endpoint URL is not the current `SITE_URL` |
| No buyer email | `RESEND_API_KEY` missing or the sender is the test address, which only delivers to the Resend account owner |
| Orders stuck at `pending` | Abandoned checkouts. Task C-12 marks them `failed` on `checkout.session.expired`, once the webhook subscribes to that event (`pnpm setup:stripe`) |
| Stripe key shows as plain text in the dashboard | Re-add it as a Secret and roll the key |
| Checkout shows prices in another currency | Stripe Adaptive Pricing. Turn it off in Stripe settings if AUD only is wanted |
| Headless browsers cannot complete Stripe Checkout | hCaptcha. Pay by hand with a test card for end-to-end checks |

## 7. Backups and rollback

### What protects what

| Layer | Protection | How to go back | Gap |
|---|---|---|---|
| Content and code | Git history on `main`. Every editor Save is a commit | `git revert <commit>` (or revert in the GitHub pull request page) and push to `main`; the build redeploys | Elisa cannot undo a save herself |
| The live site | Workers keeps the last 10 versions | `npx wrangler rollback --name epmusic` (previous) or `... rollback <version-id>`; check with `deployments status` | A rollback changes code and static files only. A later push to `main` deploys again, so revert the bad commit too |
| Orders and licences (D1) | D1 Time Travel (point-in-time restore); the current bookmark is readable with `wrangler d1 time-travel info epmusic` | `wrangler d1 time-travel restore epmusic --bookmark=<id>` or `--timestamp=<time>`. It restores the whole database, so a restore after a real sale loses orders made since: use it only with the Stripe dashboard open to re-check | Confirm the retention period on your Cloudflare plan in the D1 docs and note it here |
| Licence PDFs (R2 `licences/`) | Regenerable from D1 | Re-issue through the admin resend route once Access is on | |
| Product files (R2 `products/`) | **None.** R2 has no version history; a deleted or overwritten file is gone | Keep the master copies of every product file outside R2 (the Wix export, a shared drive) | The one real backup gap |
| Payments | Stripe holds every payment, invoice and refund | n/a | |
| Mailing list | Kit | Export a CSV from Kit now and then | |
| Secrets | Not recoverable from the dashboard | Keep keys in your password manager; rotation steps are in G section 10 | |

### Known-good marks

Before a batch of changes that could go wrong (a design change, a content import, a go-live), mark the current `main` so you can name the thing to go back to:

```bash
git tag -a preview-2 -m "what was true at this point" <commit>
git push origin preview-2
```

Agents in Claude sessions cannot push tags (only the session branch), so make tags yourself, or create a GitHub Release from `main` in the GitHub page. Tags so far: none (`b278b73`, PR #10, is the first good mark: purchase path and refund proven, images fixed).

### Going back after a bad change: the order

1. Is it content? Revert the commit on `main`. Everything about content, including Elisa's last Save, is in that history.
2. Is it the site code? Revert the pull request on GitHub (the Revert button) so `main` is correct again, then let the build run. If the site is badly broken and a build would take too long, `wrangler rollback` first, then revert.
3. Is it data? Stripe is the record for payments; restore D1 only as a last resort and reconcile against Stripe afterwards.
4. After any rollback, check the live site and place one test order in test mode.

D1 migrations are forward-only and are not undone by a code rollback; migrations 0001 to 0008 are additive, so older code keeps working with the newer schema. See G section 7.

### Backups worth adding later (not built)

- A weekly D1 export to a private R2 bucket or a GitHub artifact, for history beyond Time Travel.
- A copy of `products/` in a second storage place, if the Wix export is not kept.

## 8. Known gaps (as of this writing)

- **Cloudflare Access is not enabled**, so `/api/admin/resend` cannot be used. Needs a Zero Trust organisation and an Access application for `/api/admin/*`, or the Worker's own Access route; then set `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`.
- **Resend sends from the test address.** A verified domain (SPF/DKIM records at the registrar, through Cloudflare DNS after H3-02) is needed before real customers.
- **Product files in R2** (H1-05): uploaded to `products/<sku>/`; the nine package and choreography products deliver from their folders (C-16). The originals the client uploaded to the bucket root are still there for you to delete.
- **Cloudflare account ownership** is with you personally, not the client.
- Webhook replay and expired or tampered link tests on the live Worker still to do (C-11).

## 9. Go-live checklist (summary)

The full list is H3 in `BUILD_STATUS.md`. In order:

1. Client approves the preview (S-05). Product files uploaded and downloads tested.
2. Resend sending domain verified. Cloudflare Access on. Stripe identity, bank and ABN complete; **live keys** set as Worker secrets (H3-01).
3. Production `SITE_URL` set in Workers Builds. **Remove `PREVIEW_NOINDEX`.** Check `robots.txt` shows the sitemap and no `X-Robots-Tag: noindex`.
4. Nameservers at Crazy Domains moved to Cloudflare; the Worker gets the production hostname (H3-02); redirects from the old Wix URLs checked.
5. Re-run `pnpm setup:stripe` against the production URL with the live key (the scripts' live refusal is lifted only by H3-01).
6. One real purchase and refund on the live site (H3-03). Editor walkthrough with Elisa (H3-04). Mailing list import (H3-05). Client says go (H3-06). Cancel Wix two weeks later (H3-07).

## 10. Working rules for agents and developers

From [`../CLAUDE.md`](../CLAUDE.md): copy is verbatim from `golden/` and `content/`; prices and licence terms come from content only; design stays inside the tokens and the chosen mockup; no secrets in the repo; Stripe test mode until H3-01; schema changes (renaming or removing a field) can break Elisa's editor, so add only optional fields. One task, one commit: `[<task id>] <what>`. Material choices go to `DECISIONS.md`.

## 11. The client guide

Elisa's day-to-day guide is a Claude Doc titled "EPmusic website: day-to-day guide". It covers the editor, pages, prices, orders, emails, refunds and when to call you. Before H3-04, add your name and number to its last section, and re-read it against the live site, because it describes behaviour that is only proven in test mode until launch.

It includes ten acceptance tests for Elisa to run on the preview in test mode (browse, editor, buy, licence PDF, extra performances, perusal credit, invoice request and contact form, refund). Tests 5 to 10 need you to check results she cannot see: the order status in D1 after the refund, and that the owner email and the draft invoice arrived. The download-link test waits for H1-05 (product files in R2).

## 12. Reports from Elisa (design changes and problems)

Elisa sends reports from an unlisted page, `/report` (tasks C-13 and A-19). Each report becomes a GitHub issue on `rdaswav/epmusic` labelled `from-elisa` plus a type label (`design`, `wording`, `order`, `broken`), and also reaches you by email. If the GitHub token is not set, the report is still stored and emailed and the page says it was received but not filed.

Setup: create a fine-grained GitHub token with Issues read and write on this repo only (H1-08), add it yourself as the Worker secret `GITHUB_ISSUES_TOKEN` in the Cloudflare dashboard (a Claude session cannot store it). Create the five labels on the repo.

**The feedback loop (C-21, `deliverables/I-feedback-loop.md`).** When Elisa is signed in to `/manage/` while she sends a report, her address is recorded on the issue's first line (an HTML comment, `<!-- epmusic-report {...} -->`, which must not be edited) and in your email, and she gets a "your report has arrived" email. After that the site's GitHub webhook (`POST /api/github-webhook`, secret `GITHUB_WEBHOOK_SECRET`) emails her when a report gets `status:needs-info` (a question), `status:preview` (ready to look at, with the preview address from the newest client-visible comment) and when it goes live (a merged pull request with `Closes #n`, the label `status:live`, or the issue closed as completed). The emails are written as from Claude, the AI assistant, never as from you, go only to an address in `ADMIN_EMAILS`, link only to the site and to `*.workers.dev` previews, and are each recorded in `admin_audit` (`status-email`). A report sent while signed out has no reporter and gets no emails. In `/manage/` she sees each report's status in plain words, the preview, the pull request's "For Elisa:" text and the comments that start `<!-- client -->` (only yours or a collaborator's); her **Looks good** / **Needs more work** (with a note) and her replies come back as comments starting `<!-- from-client -->` and set `status:approved` / `status:changes-requested` on the issue and its open pull request. A `class:safe` pull request with `status:approved` merges itself once the checks pass (`merge-approved.yml`); new commits clear her decision and turn auto-merge off. She never goes to GitHub. Setup (L-02): G-deploy-runbook section 10, "The feedback loop's GitHub webhook". No D1 migration.

Triage is manual and on demand (not scheduled): start a Claude session on the repo and run `/triage`. It reads the open `from-elisa` issues, reproduces each, fixes the small ones on a branch and opens a pull request for you to review, and flags anything that changes the design beyond the chosen tokens and mockup or the copy for your decision. A merge deploys. Wording changes are never invented by the agent: copy comes from Elisa or the golden files.

## 13. Client administration (Files and Orders)

Task C-16 gives Elisa (and you) an administration area without a Cloudflare account: the API under `/api/manage/` (shapes in `deliverables/H-manage-api.md`), and the unlisted `/manage/` pages that use it (task A-20). `POST /api/admin/resend` (Cloudflare Access) is unchanged.

**What she sees on Home (A-29).** After sign-in `/manage/` opens on Home, which groups the same tiles under four headings, in this order: **Your website** (Edit the website, Files), **Orders and payments** (Orders, Payments and refunds), **Support** (Report a problem or change, Sent reports with its "waiting for you" count, What's changed, and Help only while the Help link is set in the editor) and **Email** (Mailing list). A heading disappears if all its tiles are hidden. The top menu follows the same grouping (Home, then Files; Orders; Sent reports and What's changed, each group a labelled list). The four headings are code defaults in `MANAGE_GROUPS` (`src/lib/manage-page.ts`), not editable in the editor, and need the client's approval (DECISIONS.md [A-29]). The deep links `#files`, `#orders`, `#reports` and `#changes` are unchanged. Elisa's Claude Doc guide (section 11) lives outside the repo: if it describes the Home tiles as one list, update it to match.

**Sign-in.** She types her email address; if it is in `ADMIN_EMAILS` the Worker emails a six-digit code (Resend), valid 10 minutes, single use, dead after 5 wrong tries. Every address gets the same answer, so the page never reveals who is allowed. The code is stored only as an HMAC; rate limits are 5 codes an hour and 10 a day per address, 20 an hour per IP, 30 code checks an hour per IP and 20 wrong codes a day per address; the form has Turnstile like the others. A correct code sets a 12-hour session cookie (`__Host-epm_manage`, HttpOnly, Secure, SameSite=Strict) signed with `ADMIN_SESSION_SECRET`, backed by a row in `admin_sessions` so signing out ends it on the server. Every request re-checks that the address is still in `ADMIN_EMAILS`, so removing her address locks her out at once. Changes need the same origin and a JSON (or, for upload parts, raw bytes) body, so another site cannot make her browser act.

**Passkeys (the quick way in).** After one emailed-code sign-in, `/manage/` offers "Add a passkey": she confirms with her fingerprint, face or device PIN, and from then on the sign-in page signs her in with that, no email, for 30 days. She can add one per device and remove them on the Home view. The emailed code stays as the way in on a new device and as the recovery route; ticking "Keep me signed in on this device for 30 days" there gives the same 30 days. A passkey belongs to the web address it was made on (a `workers.dev` preview passkey does not work on the live address), and it stops working the moment its address leaves `ADMIN_EMAILS`. Apply migration `0010_admin_passkeys.sql` to the real database before relying on it (G runbook). If Elisa loses a device, she removes its passkey from Home; if she cannot sign in at all, the emailed code still works. Rules and routes: `deliverables/H-manage-api.md`, DECISIONS.md [passkeys].

**Elisa's code only reaches her once the Resend sending domain is verified** (H3 launch step). Until then Resend's test sender delivers only to the Resend account owner, so **you** sign in (your address must be in `ADMIN_EMAILS`).

**Secrets** (Worker secrets, set by hand, never in the repo; H1-09):

| Secret | Value | Missing |
|---|---|---|
| `ADMIN_EMAILS` | comma-separated, case-insensitive: your address and Elisa's | every `/api/manage/` route answers 503 |
| `ADMIN_SESSION_SECRET` | at least 32 bytes, e.g. `openssl rand -base64 48` | 503. Rotating it signs everyone out (G section 10) |

`RESEND_API_KEY` and `TURNSTILE_SECRET_KEY` are needed for sign-in too. Apply migration `0007_admin_audit.sql` before deploying C-16, and keep the `SAMPLES` binding (bucket `epmusic-samples`) in `wrangler.jsonc`.

**Files.** Product files (private bucket) for the package and choreography products, the perusal PDFs (shown with the musical each is mapped to, read-only; the mapping itself is still edited in the editor), and the song samples (public bucket `epmusic-samples`, `<folder>/<name>.mp3|m4a|wav`, with their public addresses). Uploads go in parts of 5 to 50 MB (the page uses 10 MB), up to 500 MB a file; allowed types are pdf, docx, doc, zip, mp3, m4a, mp4, mov, png, jpg, jpeg, webp, txt (samples: mp3, m4a, wav, checked by their first bytes). A file with an existing name is only replaced when she confirms, and the old version goes to the trash. **Delete never erases**: the file is moved to `trash/<date and time>/<original key>` in the same bucket, which the lists and delivery ignore. To restore one, copy it back in the dashboard. Note that a deleted *sample* is still public at its trash address (the samples bucket is public); delete it from the trash in the dashboard if it must disappear.

**Orders.** The latest orders (filter by status; search by email, school, licence number or order id), each with its fulfilment steps and a Stripe dashboard link (test or live by the key). Resend emails fresh links (paid or fulfilled orders only; refunded and failed ones are refused), optionally to a corrected address that is not saved on the order. There is no refund button: refunds stay in Stripe.

**Audit.** The D1 table `admin_audit` (id, at, email, action, detail) records sign-in codes sent, sign-ins, failed sign-ins (and why), refused addresses, sign-outs, sessions ended because an address was removed, and every upload, replace, cancelled upload, delete, file download and order resend, with the admin's address. It never holds a code, a token, a secret or a buyer's address. The latest 100 are at `GET /api/manage/audit`. To read more: `npx wrangler d1 execute epmusic --remote --command "select * from admin_audit order by id desc limit 200"`.
