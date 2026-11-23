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
| Mailing list | Kit free plan, embedded form | 200 subscribers; free up to 10,000 |
| Contact form | Worker + Turnstile → email to Gmail | No third-party form service |
| Site search, member login | Dropped | Not needed for 5 products |
| Domain | Registration stays at Crazy Domains; nameservers move from `wixdns.net` to Cloudflare | `.com.au` not supported by Cloudflare Registrar; no MX records to migrate |
| Volume assumption | ~10 orders/yr | Client |

## 2. Repository layout (target)

```
/                     astro.config.mjs (tina() integration + cloudflare adapter), wrangler.jsonc,
                      package.json, CLAUDE.md, BUILD_STATUS.md, DECISIONS.md
tina/config.ts        TinaCMS schema: one collection per content type below (editor-owned fields)
content/              musicals/  reviews/  team/  posts/  pages/  settings/   (Markdown + frontmatter / JSON)
public/uploads/       TinaCloud repo-based media
src/components/       one file per component in Deliverable A §3 (editable regions in <TinaIsland>)
src/islands/          registered Tina islands (one per editable region type)
src/layouts/ src/styles/tokens.css
src/pages/            prerendered routes + tina-island/[name].ts (prerender = false)
src/pages/api/        checkout.ts, webhook.ts, contact.ts, invoice-request.ts (prerender = false)
src/pages/dl/         [token].ts signed download route (prerender = false)
src/lib/              fulfil.ts, licence.ts (pdf-lib), email.ts, links.ts, catalogue.ts, d1.ts
migrations/           D1 schema
public/               _redirects, _headers
tests/                e2e (Playwright), copy-verbatim check, link check, unit tests (vitest)
golden/               frozen Phase 1 copy extracts (JSON per URL) used by the verbatim check
.claude/agents/       sub-agent definitions (§4)
.claude/commands/     /build-phase loop (§5)
```

**Build:** `tinacms build && astro build` (Tina generates its client and the `/admin` app first). Build-time variables: `PUBLIC_TINA_CLIENT_ID`, `TINA_TOKEN`, `SITE_URL`. The Tina editing branch comes from `WORKERS_CI_BRANCH` (falls back to `main`).

**Price integrity:** the editor holds the prices. The build generates `catalogue.json`, and the Worker creates Checkout Sessions from that server-side file only, never from browser input.

## 3. Phases

Each phase lists its exit checks (automated, run by `qa-verifier`) and its **gates** (the only places the loop stops). Task-level detail lives in `BUILD_STATUS.md`.

| Phase | Goal | Automated exit checks | Gates (loop stops) |
|---|---|---|---|
| **0. Decisions & accounts** | Everything a human must provide | — | DECISION: design direction, licence options, pay-by-invoice, copy fixes, launch window · HUMAN: client creates GitHub org, Cloudflare, Stripe (identity check and bank), Kit, Resend accounts and adds you; Wix product files exported; Crazy Domains access confirmed |
| **1. Foundations & content** | Scaffold, tokens, golden copy, all content in collections, assets local | `npm run build` passes; `check:copy` 100% verbatim vs `golden/`; every image has non-empty alt; asset manifest complete | HUMAN: upload package files to R2 (secrets/credentials) |
| **2. Components & pages** | Chosen design across every page | Build passes; Playwright renders every route at 390/768/1280px with no horizontal scroll and no console errors; `check:copy` passes; axe has no serious violations; persona rules test (price, Elisa, phone/email visible in first viewport) | DECISION: client approves preview URL |
| **3. Commerce** (Stripe **test mode**) | Checkout, delivery, licence, invoice, perusal credit, extra licence, (invoice request if chosen) | Worker unit tests; e2e test-mode purchase for every SKU produces email, valid signed links, a licence PDF with the right fields and an invoice; webhook idempotent on replay; links expire | DECISION: client approves licence and invoice layout · HUMAN: live Stripe keys and webhook secret set |
| **4. Editor, forms, SEO** | Tina schema complete, visual editing on home and show pages, contact form, Kit embed, Deliverable B checklist, redirects | `tinacms build` passes; every content file validates against `tina/config.ts`; in `tinacms dev`, an edit to a show's price and a review appears in the island preview and in the committed file; `/admin` loads on the preview deploy; Lighthouse ≥ 90 on 4 routes (mobile); JSON-LD validates; every old URL from the Phase 1 sitemap returns 200 or 301 | HUMAN: editor walkthrough with client; client imports offline list into Kit |
| **5. Launch** | Go live, then retire Wix | Pre-flight script: DNS records staged, SPF/DKIM valid, sitemap submitted, redirects live | HUMAN: nameserver change at Crazy Domains; one real purchase and refund; client says go; cancel Wix after 2 weeks |

## 4. Agent roster (cheap by default)

The orchestrator is the main session. It plans, dispatches, reviews diffs at gates and never writes bulk code itself. Sub-agents get narrow briefs: a task ID, input file paths and acceptance criteria. They don't get the whole conversation.

| Agent | Model | Does | Never does |
|---|---|---|---|
| `content-migrator` | haiku | Golden extract → content collection files; asset download manifests; alt-text drafting from Phase 1 descriptions | Change wording; invent facts |
| `component-builder` | sonnet | Astro components and layouts from tokens + chosen mockup; responsive and a11y | Introduce new visual styles not in tokens/mockup |
| `page-assembler` | haiku | Wire pages from Deliverable D §3 mapping using existing components | Create new components |
| `worker-engineer` | sonnet | Worker routes, Stripe, D1, R2, licence PDF, email, tests | Touch live keys; change prices or licence terms |
| `seo-auditor` | haiku | Meta, JSON-LD, sitemap, redirects, alt-text audit per Deliverable B | Rewrite copy (meta descriptions only from existing copy) |
| `qa-verifier` | haiku | Runs the check scripts, reads results, reports PASS/FAIL with evidence | Fix code (reports only) |

Definitions live in `.claude/agents/`. Escalate to sonnet only when a haiku task fails twice; escalate to the orchestrator only on a third failure.

## 5. The build loop

`/build-phase <N>` (in `.claude/commands/build-phase.md`) runs one phase to its gate:

1. Read `CLAUDE.md`, `BUILD_STATUS.md` and this phase's row.
2. Take the next task that is `AUTO`, unchecked and has its dependencies met. Dispatch it to its agent with a brief (task ID, inputs, acceptance criteria).
3. Run `qa-verifier` on the result. **PASS** → one commit per task (`[P<phase>-<id>] …`), tick it, append any judgement calls to `DECISIONS.md`. **FAIL** → retry with the failure evidence (max 2, the second on sonnet), then mark `BLOCKED: <reason>` and move on.
4. Repeat until no `AUTO` task is runnable.
5. Run the phase exit checks. Push the branch. Write a **gate report** at the top of `BUILD_STATUS.md`: what's done, what's blocked, and the exact human actions or decisions needed (one line each). Stop.

To run unattended: `/loop /build-phase <N>`. The loop ends itself when the gate report is written.

**Stop only for:**
- **Human touch:** account creation, identity checks, credentials and secrets, DNS at the registrar, Wix exports, live money, client sign-off.
- **Material design decisions:** any visual change beyond tokens + chosen mockup, any copy change, new page types, prices or licence terms, adding a vendor, anything with a running cost.

Everything else (naming, file structure, library choice within the stack, test strategy, component APIs) the orchestrator decides and logs in `DECISIONS.md`.

## 6. Environment notes

- Build agents need network access to `api.stripe.com`, `api.cloudflare.com`, `api.resend.com`, TinaCloud's API (for `tinacms build`) and the npm registry. Add hosts to the cloud environment only when a call is blocked. Until TinaCloud credentials exist, agents build with `tinacms dev`'s local mode.
- Secrets (Stripe keys, webhook secret, Resend key, link-signing key, `TINA_TOKEN`) are set by a human with `wrangler secret put`, Workers Builds variables, or the session's credential prompt. They never go in the repo.
- The GitHub repo should move to the client's organisation in Phase 0. Cloudflare's Git integration deploys from it, and TinaCloud commits to it.
- **Risk:** Tina's React-free Astro visual editing is recent (mid-2026). If island editing misbehaves for a region, that region falls back to sidebar-form editing in `/admin`; content and schema are unchanged. Log any fallback in `DECISIONS.md`.
