# Build status

<!-- GATE REPORT: the build loop writes the latest gate report here. -->
**Current phase:** 0 (waiting on decisions and accounts)
**Last gate report:** none yet

Legend: `AUTO` = loop runs it · `HUMAN` = needs a person · `DECISION` = material decision · `[x]` done · `BLOCKED: reason`

## Phase 0: Decisions & accounts
- [ ] P0-01 DECISION: design direction chosen (proposal decision 1)
- [ ] P0-02 DECISION: licence options (proposal decision 2)
- [x] P0-03 DECISION: pay-by-invoice at launch: **yes** (decided 23 Nov 2026)
- [ ] P0-04 DECISION: approve copy-fix list (decision 4)
- [ ] P0-05 DECISION: launch window (decision 8)
- [ ] P0-06 HUMAN: client GitHub org created; repo transferred; you added as admin
- [ ] P0-07 HUMAN: Cloudflare account (client) with you as member; R2 and D1 enabled
- [ ] P0-08 HUMAN: Stripe account (client): identity, bank, ABN, statement descriptor; you added as developer
- [ ] P0-09 HUMAN: Resend and Kit accounts (client email); API keys handed over securely
- [ ] P0-13 HUMAN: TinaCloud account (client) on Free plan; project connected to the client's GitHub repo; you invited as the second user; `PUBLIC_TINA_CLIENT_ID` and `TINA_TOKEN` set as Workers Builds variables
- [ ] P0-10 HUMAN: Wix exports: product files for all 11 products, orders CSV, contacts CSV
- [ ] P0-11 HUMAN: Crazy Domains login available for launch day
- [ ] P0-12 DECISION: privacy policy and terms-of-sale page text (new copy, client to approve)

## Phase 1: Foundations & content
- [ ] P1-01 AUTO (orchestrator): scaffold Astro + `@astrojs/cloudflare` adapter + `@tinacms/astro` integration + wrangler (`nodejs_compat`, pinned `SESSION` KV) + scripts (`build` = `tinacms build && astro build`, `check:copy`, `check:links`, `test:e2e`)
- [ ] P1-01b AUTO (orchestrator): `tina/config.ts` schema for musicals, reviews, team, posts, pages, settings (field names fixed before content migration)
- [ ] P1-02 AUTO (content-migrator): re-crawl the 33 URLs; freeze verbatim extracts into `golden/`
- [ ] P1-03 AUTO (component-builder): `tokens.css` from Deliverable A JSON tokens
- [ ] P1-04 AUTO (content-migrator): musicals collection in `content/musicals/` matching the Tina schema (5 entries, all fact/synopsis/songs/inclusions/reviews fields)
- [ ] P1-05 AUTO (content-migrator): reviews, team, clients, posts, page singletons, settings
- [ ] P1-06 AUTO (content-migrator): download images/PDFs/audio from Wix CDN into `public/uploads` (Tina repo-based media) with manifest
- [ ] P1-07 AUTO (qa-verifier): `check:copy` 100% against `golden/`
- [ ] P1-08 HUMAN: upload package files (from P0-10) to R2 `epmusic-deliverables`

## Phase 2: Components & pages
- [ ] P2-01 AUTO (component-builder): header, utility strip, mobile nav, footer
- [ ] P2-02 AUTO (component-builder): hero, founder card, trust bar, musical card, fact panel, buy panel, sticky mobile CTA
- [ ] P2-03 AUTO (component-builder): testimonial, client list, video facade, audio list, enquiry form, blog card/article, breadcrumb
- [ ] P2-04 AUTO (page-assembler): home, musicals, 5 detail pages
- [ ] P2-05 AUTO (page-assembler): buy, workshops, reviews (+ clients), team, videos, contact, submissions, credits, blog, posts, 404
- [ ] P2-06 AUTO (qa-verifier): responsive, axe, persona-rule and copy checks
- [ ] P2-07 AUTO (orchestrator): deploy preview URL
- [ ] P2-08 DECISION: client approves preview

## Phase 3: Commerce (Stripe test mode)
- [ ] P3-01 AUTO (worker-engineer): D1 schema; catalogue.json generation from content
- [ ] P3-02 AUTO (worker-engineer): `/api/checkout` (custom fields: school, performances, optional dates/venue; extra-performance line item; invoice_creation; promo codes)
- [ ] P3-03 AUTO (worker-engineer): webhook with signature check and idempotency
- [ ] P3-04 AUTO (worker-engineer): signed expiring `/dl/` links from R2; resend endpoint behind Cloudflare Access
- [ ] P3-05 AUTO (worker-engineer): licence PDF (template from current PRL conditions; options from P0-02)
- [ ] P3-06 AUTO (worker-engineer): buyer email + owner notification via Resend
- [ ] P3-07 AUTO (worker-engineer): perusal → one-use $50 promotion code; extra licence → amended licence by licence number
- [ ] P3-08 AUTO (worker-engineer): invoice-request flow: school submits form → Stripe invoice sent (card or bank transfer) → `invoice.paid` webhook runs the same fulfilment (files, licence, owner notification)
- [ ] P3-09 AUTO (qa-verifier): e2e test purchase for every SKU; replay webhook; expiry test
- [ ] P3-10 DECISION: client approves licence PDF and invoice layout
- [ ] P3-11 HUMAN: live keys and webhook secret set; live webhook endpoint registered

## Phase 4: Editor, forms, SEO
- [ ] P4-01 AUTO (component-builder): register Tina islands and wrap editable regions (hero, musical cards, fact panel, inclusions, reviews, team, page text) in `<TinaIsland>`; `primary` island per page
- [ ] P4-01b AUTO (qa-verifier): `tinacms build` passes; scripted edit in `tinacms dev` updates island preview and committed file; `/admin` loads on preview deploy
- [ ] P4-02 AUTO (worker-engineer): contact form + Turnstile; Kit embed
- [ ] P4-03 AUTO (seo-auditor): titles/meta, JSON-LD, sitemap, `_redirects` for every old URL, alt-text audit
- [ ] P4-04 AUTO (qa-verifier): Lighthouse ≥ 90 ×4 routes; old-URL sweep; scripted editor edit appears on preview
- [ ] P4-05 HUMAN: TinaCMS walkthrough with client (click-to-edit, forms, images, blog post); one-page guide delivered
- [ ] P4-06 HUMAN: client imports offline list into Kit

## Phase 5: Launch
- [ ] P5-01 AUTO (orchestrator): pre-flight (DNS zone staged in Cloudflare, SPF/DKIM, redirects, sitemap)
- [ ] P5-02 HUMAN: change nameservers at Crazy Domains to Cloudflare
- [ ] P5-03 HUMAN: real purchase + refund on live site
- [ ] P5-04 HUMAN: client says go; announce to mailing list (optional)
- [ ] P5-05 HUMAN: cancel Wix plan after 2 weeks
