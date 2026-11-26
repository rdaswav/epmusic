# Deliverable F — Build Plan (agent-driven)

**Supersedes:** Deliverable D §1 (stack) and §6 (out of scope). D's §3 content→component mapping and §4 interactions remain the page spec, read through this plan's stack.
**Live state:** [`BUILD_STATUS.md`](../BUILD_STATUS.md), the single checklist the build loop reads and updates.
**Rules for every agent:** [`CLAUDE.md`](../CLAUDE.md).

---

## 1. Decision record (23 Nov 2026)

| Topic | Decision | Basis |
|---|---|---|
| Platform | Leave Wix | Commercial terms |
| Site | Astro with the `@astrojs/cloudflare` adapter: every page prerendered; only `/tina-island/*`, `/api/*` and `/dl/*` run on demand | Static speed for visitors; one deploy holds pages, editor route and commerce API |
| Hosting | One Cloudflare Worker (static assets + on-demand routes), `nodejs_compat` flag, `SESSION` KV namespace ID pinned in `wrangler.jsonc` | Free tier; Tina's island route needs `nodejs_compat`; an unpinned SESSION KV breaks the second editor-triggered deploy ([Tina: Cloudflare Workers](https://tina.io/docs/tinacloud/deployment-options/cloudflare-workers)) |
| Editor | **TinaCMS** via **TinaCloud Free** (2 users: client + you), React-free Astro visual editing with `@tinacms/astro`; editable regions wrapped in `<TinaIsland>` | Client asked for TinaCMS: click-to-edit on a live preview plus sidebar forms; commits to the repo ([Tina: Astro visual editing](https://tina.io/docs/contextual-editing/astro), [pricing](https://tina.io/pricing)) |
| Editor media | TinaCloud repo-based media (images committed to the repo) | Images stay in Git with the content; Astro optimises them at build |
| Editorial workflow | Not used (Free plan has none; client publishes directly; Git history is the undo) | Team plan ($24/month) adds draft branches and review; revisit only if the client wants approval steps |
| Payments | **Stripe Checkout** (not Square) | No in-person need; lowest friction for card-on-site; Square has no digital delivery |
| Delivery | Worker on `checkout.session.completed` → R2 private files via signed, expiring links + licence PDF + email | Replaces Wix Stores' download emails |
| Licence | Auto-generated PDF (pdf-lib) per order; tailoring options in proposal decision 2 | Client wants it automatic |
| Invoice | Stripe post-payment invoice (`invoice_creation`), titled "Invoice", ABN shown, "No GST has been charged"; `GST_REGISTERED` flag switches to "Tax Invoice" | Client is not GST-registered ([ATO](https://www.ato.gov.au/businesses-and-organisations/gst-excise-and-indirect-taxes/gst/tax-invoices)); 0.4% per invoice, capped ([Stripe](https://support.stripe.com/questions/pricing-for-post-payment-invoices-for-one-time-purchases-via-checkout-and-payment-links)) |
| Order records | Cloudflare D1 (orders, licence numbers, idempotency) | Needed for extra licences, re-sends, licence numbering |
| Transactional email | Resend (free tier), sender `orders@epmusic.com.au`, reply-to the Gmail | Needs SPF/DKIM records in Cloudflare DNS |
| Design direction | **Option A, "Familiar, refined"** (chosen by the client 2026-11-25; files in `mockups/chosen/`) | Teal palette, Fraunces / Jost / Oswald, the current site's look with the structure fixed. Applied in Track S |
| Mailing list | Kit free plan, embedded form | 200 subscribers; free up to 10,000 |
| Contact form | Worker + Turnstile → email to Gmail | No third-party form service |
| Site search, member login | Dropped | Not needed for 5 products |
| Domain | Registration stays at Crazy Domains; nameservers move from `wixdns.net` to Cloudflare | `.com.au` not supported by Cloudflare Registrar; no MX records to migrate |
| Volume assumption | ~10 orders/yr | Client |
| Build order | Dependency tracks, not phases; design-neutral until the skin track | Lets the build proceed before the design choice and with the fewest human stops (§3) |

## 2. Repository layout (target)

```
/                     astro.config.mjs (tina() integration + cloudflare adapter), wrangler.jsonc,
                      package.json, CLAUDE.md, BUILD_STATUS.md, DECISIONS.md
tina/config.ts        TinaCMS schema: one collection per content type below (editor-owned fields)
content/              musicals/  reviews/  team/  posts/  pages/  settings/   (Markdown + frontmatter / JSON)
public/uploads/       TinaCloud repo-based media
src/components/       one file per component in Deliverable A §3 (editable regions in <TinaIsland>)
src/themes/           wireframe.css now; <direction>.css added by Track S
src/islands/          registered Tina islands (one per editable region type)
src/layouts/ src/styles/tokens.css
src/pages/            prerendered routes + tina-island/[name].ts (prerender = false)
src/pages/api/        checkout.ts, webhook.ts, contact.ts, invoice-request.ts (prerender = false)
src/pages/dl/         [token].ts signed download route (prerender = false)
src/lib/              fulfil.ts, licence.ts (pdf-lib), email.ts, links.ts, catalogue.ts, d1.ts
migrations/           D1 schema
public/               _redirects, _headers
tests/                e2e (Playwright), copy-verbatim check, link check, unit tests (vitest)
golden/               frozen copy extracts from the audit (JSON per URL) used by the verbatim check
.claude/agents/       sub-agent definitions (§4)
.claude/commands/     /build loop (§5)
```

**Build:** `tinacms build && astro build` (Tina generates its client and the `/admin` app first). Build-time variables: `PUBLIC_TINA_CLIENT_ID`, `TINA_TOKEN`, `SITE_URL`. The Tina editing branch comes from `WORKERS_CI_BRANCH` (falls back to `main`).

**Price integrity:** the editor holds the prices. The build generates `catalogue.json`, and the Worker creates Checkout Sessions from that server-side file only, never from browser input.

## 3. Tracks (replaces the linear phases)

The first plan ran as a line: decisions, content, components, commerce. That tied the whole build to the design choice and stopped at every human step. It is now organised by dependency. Everything that does not depend on a person's choice is built first, and the choices that remain are made swappable instead of blocking.

| Track | What it builds | Needs a human? | Done when |
|---|---|---|---|
| **A. Core site** | Scaffold, editor schema, verbatim content, assets, neutral-themed components and every page, Tina islands, SEO | No | `A-16`: wireframe QA passes |
| **C. Commerce** | Checkout, webhook, download links, licence PDF, emails, perusal credit, invoice requests, contact form | Only for the final real-service check (`C-11`) | `C-10` passes on emulation; `C-11` once keys exist |
| **S. Skin** | The chosen design's theme and any structural variants, then a preview | The design choice (`H2-01`), then client approval (`S-05`) | Client approves the preview |
| **L. Launch** | Pre-flight checks, then the human launch pack | Yes, by nature | Live |
| **H. Human packs** | Accounts, decisions, launch actions | These are the human work | See `BUILD_STATUS.md` |

### Why the design choice no longer blocks the build

- **Structure and style are separate.** Components emit semantic HTML with stable class names and data attributes. Every visual decision comes from CSS custom properties. The only theme before Track S is `wireframe`: system fonts, greys, plain spacing, no brand colour. Nothing built earlier can be a design decision by construction.
- **The persona rules are structural,** so they are tested on the wireframe: price on every musical card; Elisa, phone and email in the first viewport.
- **Musical cards carry `data-roles`, `data-minutes` and `data-season`.** A filter or comparison table added later needs no content changes.
- **A skin is `src/themes/<name>.css`** plus, where a direction needs one, a small structural variant (Show Finder's filter, Front Office's table, Storybook's chapters). Directions close to the neutral structure (Familiar, Curtain Call, Playbill, Classroom) are mostly CSS.
- **Rough cost of the choice after everything else is built:** one track of four AUTO tasks (`S-01` to `S-04`) plus the client's approval.

### Other choices default instead of blocking

| Choice | Default the build uses | Changed by |
|---|---|---|
| Licence options | Recommended set, stored in Tina `settings` | Editing a setting |
| Wording fixes | None: all copy verbatim | The client, in the editor, later |
| Privacy policy and terms | DRAFT pages built but not linked | Client approval before `L-01` |
| Kit form | Placeholder embed | Form ID from `H1-04` |
| Repo location | Stays where it is | `H1-06` before launch |
| Launch window | Not needed until Track L | `H2-05` |

### What emulation covers, and what it doesn't

Before keys exist the loop builds and tests against local emulation: wrangler/miniflare for D1, R2 and KV; the Stripe SDK with mocked HTTP and correctly signed webhook fixtures; Resend mocked; Turnstile's public test keys; Tina in local mode. This proves our own logic. It does **not** prove Stripe's, Resend's or Tina's real behaviour, so `C-11` re-runs the end-to-end tests against real Stripe test mode, Resend and R2 automatically once the keys appear.

## 4. Agent roster (cheap by default)

The orchestrator is the main session. It plans, dispatches, reviews diffs at hand-off and never writes bulk code itself. Sub-agents get narrow briefs: a task ID, input file paths and acceptance criteria. They don't get the whole conversation.

| Agent | Model | Does | Never does |
|---|---|---|---|
| `content-migrator` | haiku | Golden extract → content collection files; asset download manifests; alt-text drafting from Phase 1 descriptions | Change wording; invent facts |
| `component-builder` | sonnet | Astro components and layouts in the neutral wireframe theme; Tina islands; responsive and a11y | Introduce brand colours, fonts or visual styling before Track S |
| `skin-builder` | sonnet | Theme CSS and structural variants for the chosen direction (Track S only) | Run before `H2-01`; change content or copy |
| `page-assembler` | haiku | Wire pages from Deliverable D §3 mapping using existing components | Create new components |
| `worker-engineer` | sonnet | Worker routes, Stripe, D1, R2, licence PDF, email, tests on emulation | Touch live keys; change prices or licence terms |
| `seo-auditor` | haiku | Meta, JSON-LD, sitemap, redirects, alt-text audit per Deliverable B | Rewrite copy (meta descriptions only from existing copy) |
| `qa-verifier` | haiku | Runs the check scripts, reads results, reports PASS/FAIL with evidence | Fix code (reports only) |

Definitions live in `.claude/agents/`. Escalate to sonnet only when a haiku task fails twice; escalate to the orchestrator only on a third failure.

## 5. The build loop

`/build [track]` (in `.claude/commands/build.md`) works through the dependency graph in `BUILD_STATUS.md`:

1. Read `CLAUDE.md`, `BUILD_STATUS.md` and `DECISIONS.md`.
2. **Detect.** For every unticked HUMAN task with a `detect:` check, run it. If it passes, tick it. People never need to announce that they finished something.
3. **Pick runnable tasks:** `AUTO`, unticked, every `needs:` ticked, not `BLOCKED`, in the requested track (default: all). Run one task per track at once (Tracks A and C touch different files), each in its own git worktree, and dispatch each to its named agent with a brief.
4. **Verify** with `qa-verifier`. PASS → merge the worktree into the branch, one commit per task (`[A-07] …`), tick it, log judgement calls in `DECISIONS.md`. FAIL → retry with the failure evidence (second retry on sonnet), then mark `BLOCKED: <reason>` and carry on with other tasks.
5. Repeat until nothing is runnable. Push the branch. Write the **hand-off report** at the top of `BUILD_STATUS.md`: done this run; blocked tasks with reasons; the human packs still needed, each with the tasks it unlocks; any decision still open and the default in use. Stop.

**Running with the least input.** `/loop 2h /build`: each tick runs the detect checks and continues if something was unblocked. A tick with nothing to do ends immediately after reading two files. The person's whole job is to complete the packs in `BUILD_STATUS.md`; the loop notices.

**The loop stops only for:**
- **Human touch:** account creation, identity checks, credentials, DNS at the registrar, Wix exports, live money, client sign-off. Each is a HUMAN task; the loop keeps working on everything else.
- **Material decisions with no default:** today only the design direction (`H2-01`, which stops Track S alone) and the client's preview approval (`S-05`).
- **Anything outside the rules:** a visual change before Track S, any copy change, new page types, changed prices or licence terms, a new vendor or running cost.

Everything else (naming, file structure, library choice within the stack, test strategy, component APIs) the orchestrator decides and logs in `DECISIONS.md`.

## 6. Environment notes

- **Deploy runbook (S-04p):** [`G-deploy-runbook.md`](G-deploy-runbook.md) holds the order of operations, the Cloudflare token permissions, the scripts that create the account resources, the Stripe test webhook and the preview deploy (`pnpm setup:cloudflare`, `pnpm deploy:preview`, `pnpm setup:stripe`), rollback and secret rotation. The human checklists below stay the source for Access and R2.
- Build agents need network access to `api.stripe.com`, `api.cloudflare.com`, `api.resend.com`, TinaCloud's API (for `tinacms build`) and the npm registry. Add hosts to the cloud environment only when a call is blocked. Until TinaCloud credentials exist, agents build with `tinacms dev`'s local mode.
- Credentials are read from environment variables named in `BUILD_STATUS.md` (`H1-*`). `detect:` checks look for them, so setting them is the signal that a pack is done.
- Secrets (Stripe keys, webhook secret, Resend key, link-signing key, `TINA_TOKEN`) are set by a human with `wrangler secret put`, Workers Builds variables, or the session's credential prompt. They never go in the repo.
- The GitHub repo should move to the client's organisation before launch (`H1-06`). Cloudflare's Git integration deploys from it, and TinaCloud commits to it.
- **Download links and admin resend (C-04), human checklist at H1-01.** The Worker refuses `/api/admin/*` without a valid Access JWT, so until these steps are done the resend endpoint answers 401/403 and nothing else changes.
  1. Zero Trust dashboard: note the team domain (`<team>.cloudflareaccess.com`) and turn on an identity method (One-time PIN is enough).
  2. Access > Applications > Add > Self-hosted. Name "EPmusic admin". Add one destination per hostname that serves the Worker: the production hostname (`www.epmusic.com.au`) and every preview hostname in use, each with path `api/admin/`. Session duration: 24 hours.
  3. Policy: action Allow, include Emails = the owner's address (and yours). No "Everyone", no bypass rule, no service-token rule unless one is needed.
  4. Copy the application's Audience (AUD) tag from its overview.
  5. In the Worker: `wrangler secret put ACCESS_TEAM_DOMAIN` (`<team>.cloudflareaccess.com`), `wrangler secret put ACCESS_AUD` (the AUD tag), `wrangler secret put DOWNLOAD_SIGNING_KEY` (output of `openssl rand -base64 48`). Set `SITE_URL` to the deployment's https origin (preview URL now, `https://www.epmusic.com.au` at launch), and `DOWNLOAD_LINK_DAYS` only to change the 30-day default.
  6. Workers settings: turn off the `workers.dev` and preview URLs, or enable Cloudflare Access on them. The Worker's own JWT check still refuses them either way.
  7. R2 bucket `epmusic-deliverables`: leave public access off (no r2.dev subdomain, no custom domain). Upload each product's files to `products/<sku>/<file name>`, the same names as the product's `files` list.
  8. Check: `curl -i -X POST https://<host>/api/admin/resend` is stopped by Access (a redirect or Access page, not the Worker's JSON). Then `cloudflared access login https://<host>/api/admin/resend` and `cloudflared access curl https://<host>/api/admin/resend -X POST -H 'content-type: application/json' -d '{"orderId":"<id>"}'` returns fresh links.
- **Invoice requests (C-08), owner instruction.** A school's request creates a DRAFT invoice in Stripe and emails the owner a link. Open it, check it, and click "Send invoice"; the school pays by card on Stripe's page. If the school pays by bank transfer instead, open the invoice in the Dashboard and choose "Mark as paid" > "Paid out of band": Stripe then sends the same `invoice.paid` event and the downloads, licence and emails go out automatically. Add `invoice.paid`, `invoice.voided` and `invoice.marked_uncollectible` to the webhook endpoint's events. Set the Worker secret `TURNSTILE_SECRET_KEY` and the build variable `PUBLIC_TURNSTILE_SITE_KEY` (Cloudflare Turnstile widget for the site hostnames).
- **Contact form and mailing list (C-09).** `/api/contact` verifies Turnstile (same `TURNSTILE_SECRET_KEY` and `PUBLIC_TURNSTILE_SITE_KEY` as the invoice form) and emails the owner (`OWNER_EMAIL`, else Site settings > contact email) through Resend; apply migration `0004_rate_limits.sql` to D1. The mailing-list form ID lives in Site settings > Mailing list > `kitFormId` (editable in Tina); until H1-04 sets it the footer form is disabled. Enter the numeric ID from Kit's form embed code.
- **Risk:** Tina's React-free Astro visual editing is recent (mid-2026). If island editing misbehaves for a region, that region falls back to sidebar-form editing in `/admin`; content and schema are unchanged. Log any fallback in `DECISIONS.md`.
