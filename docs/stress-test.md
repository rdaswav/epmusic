# EPmusic build plan: stress test

**Date:** 23 Nov 2026
**Scope:** review of `README.md`, `CLAUDE.md`, `DECISIONS.md`, `BUILD_STATUS.md`, `deliverables/A–F`, `mockups/`, `phase1/` and `index.html` before any more code is written.
**Status:** opinion for Raz to accept or reject. Nothing in the repo has been changed apart from adding this file.

---

## 0. What this product actually is

It helps to correct the framing first, because it changes which tools are relevant.

EPmusic is not an artist or band site. It is a **small B2B catalogue and licensing shop**: five primary school musicals sold to schools as $200–$250 packages (script, rehearsal and performance tracks, sheet music, backdrops, one performing rights licence), plus $100 choreography videos, a $35 extra licence and a $50 perusal script. The buyer is a teacher or Head of Music comparing options, often paying against a purchase order. The site's job is: show the five shows with facts and prices, build trust (Elisa, reviews, 60+ schools), take enquiries, sell and deliver digital packages, and issue licences.

Volume, from the client (F §1): **about 10 orders a year**, so roughly $2,500–$3,000 of revenue through the site. Every cost and complexity judgement below is anchored to that number.

**What exists today:** no code. The repo holds research and planning only: a verbatim content audit of the 33 Wix URLs, a design-token spec, an SEO checklist, seven self-contained HTML mockups, a platform options study, a build plan (F), a phase checklist, six sub-agent definitions and a `/build-phase` loop. Every Phase 0 item except pay-by-invoice is still open, including the design direction (P0-01).

**Chosen architecture (F §1):** Astro, every page prerendered, deployed as one Cloudflare Worker that also serves the Tina island route, a Stripe Checkout API, a webhook, and signed R2 download links. TinaCMS (TinaCloud Free, 2 seats) for editing, with React-free Astro visual editing. Stripe Checkout plus post-payment invoices, D1 for orders and licence numbers, pdf-lib licence PDFs, Resend for transactional email, Kit for the mailing list, Turnstile on the contact form. Domain stays at Crazy Domains with DNS moved to Cloudflare.

---

## 1. Approach and design: is the architecture sound?

### What holds up

- **Leaving Wix for a Git-based static site is a sound base for the Claude editing path.** Content as structured files, every change a commit, preview URLs per branch and one-click rollback is exactly the substrate Claude works best on. No hosted builder gives you that.
- **Structured musical entries** (one record per show feeding cards, fact panels, prices and the checkout catalogue) fix the content drift the audit found (flags 2–5, 14) at the source. Good.
- **Price integrity** (checkout built from a server-side catalogue, never from request input) is correct and cheap to keep.
- **Client owns every account**, Raz is a collaborator. Correct, keep it.
- **DNS plan** (keep registration at Crazy Domains, move nameservers to Cloudflare, no MX records at risk) is right and low risk.
- **The content audit and SEO work** are thorough and reusable whatever platform is chosen.

### Risks and gaps

1. **The governing rules contradict your new priority.** `CLAUDE.md`, the agent definitions and F §5 were written for a one-shot migration of a frozen design:
   - "Design stays within tokens + the chosen mockup. New visual styles are a material decision: stop and log them."
   - "Copy is verbatim. Never reword."
   - Persona rules (price on every card, Elisa in the first viewport, phone and email on every page) are enforced as tests.

   Those are right for *agents migrating content unattended*. They are wrong for *the owner iterating on her own site*. If Elisa opens Claude in six months and asks for a new hero layout or rewrites her About paragraph, these rules tell Claude to refuse and stop. The rules need to be split into a locked platform layer and an open design and content layer (see §3 and §4).

2. **Commerce is heavily over-built for 10 orders a year.** Phase 3 plans: D1 schema, catalogue generation, a checkout API with custom fields and extra-performance line items, signature-checked idempotent webhooks, HMAC-signed expiring R2 links, a protected resend endpoint, pdf-lib licence generation, buyer and owner emails via Resend, perusal-to-promo-code automation, amended-licence-by-number flow, and an invoice-request flow driving `invoice.paid` fulfilment. That is most of the project's custom code, most of its failure modes and most of its future maintenance, to automate about 10 events a year (under one a month). At this volume Elisa could email every buyer by hand in less total time than one debugging session on a missed webhook. See §5 for a cut-down version.

3. **The design direction is a gate on the build.** P0-01 sits in Phase 0, and Phase 2 builds components straight to "the chosen mockup". The tokens in Deliverable A are one direction's palette (curtain red, spotlight gold, Fraunces and Inter, close to Curtain Call), not a neutral system. If Elisa picks Familiar (teal, Georgia, Jost) or Show Finder (filter UI), both the tokens and parts of the component structure change. This is the opposite of platform first.

4. **The editor is wired last.** Tina's visual editing (P4-01) comes after every component and page is built (Phase 2) and after commerce (Phase 3). The editor is the riskiest integration (React-free Astro visual editing is new, needs an on-demand island route, `nodejs_compat` and a pinned KV namespace; F §6 already flags it). It should be proven in week one, on a skeleton, not retrofitted after 20 components exist.

5. **One Worker for everything couples content edits to commerce deploys.** Every Tina save triggers a full build and deploy of the Worker that also runs checkout and webhooks. A content commit that breaks the build (bad frontmatter, a schema mismatch) blocks commerce fixes until someone repairs it. Cloudflare keeps the last good version live, so this is not an outage risk, but it is a coupling worth knowing about. Splitting is not worth it now if commerce is cut down; worth revisiting only if commerce stays large.

6. **Repo-based media will not scale to audio.** Images in Git are fine. Song samples (dozens of MP3s across five shows) and any video should not be committed. Put samples in a public R2 bucket (or keep YouTube for video) and store only URLs in content. Package deliverables already go to private R2, which is right.

7. **No editorial workflow, and none needed for content, but design changes need one.** Tina Free commits straight to `main` and deploys live. That is acceptable for typo fixes and reviews. It is not acceptable for "try a new colour scheme". Design work needs branches and preview URLs, which the Claude path gives you for free (see §4).

8. **Seven vendor accounts for a ten-order business.** GitHub, Cloudflare, TinaCloud, Stripe, Resend, Kit, plus Crazy Domains. Each is free or cheap, but each is a login, a renewal, a policy change, and something Raz has to understand when it breaks. Resend can go if order emails come from Stripe (receipts) and Elisa sends files manually or via one simple email path. Kit is justified only if she actually sends newsletters (200 subscribers).

9. **The docs contradict each other.** `README.md` still says "the existing Wix platform + checkout are retained". Deliverable A's header says "Wix hosting + existing checkout retained", A §4 maps to Wix product pages, B targets "the retemplated Wix site", and D's main body recommends rebuilding inside Wix (only a banner says it is superseded). Agents read these files as instructions. A haiku sub-agent reading A will get the wrong constraint. Clean this up before any build loop runs.

10. **Bus factor.** Raz is the only person who can fix the platform layer. That is fine if he accepts it, but it should be an explicit choice, and it is the strongest argument for a hosted builder (see §2).

11. **Smaller gaps:** no analytics or uptime check in the plan; the Google reviews badge (4.9 from 8) needs a source or a manual field; `golden/` verbatim checks only make sense during migration and should be retired after launch; licence wording has known defects ("(INSERT NUMBER)", flag 7) that an automated PDF would faithfully reproduce.

### Decisions in F §1 (the de facto decisions log) that don't hold up

`DECISIONS.md` has no build decisions yet; the real decision record is F §1. Reviewing it line by line:

| Decision | Verdict | Why |
|---|---|---|
| Leave Wix | Holds, conditionally | Holds on cash: the custom stack is about A$500/yr cheaper than Wix. Once Raz's time is counted, even the cut-down build only roughly matches Wix (see §2). |
| Astro, prerendered, one Worker | Holds | Right tool. Coupling noted above; acceptable once commerce is small. |
| TinaCMS (TinaCloud Free) | Holds, with a caveat | Best Git-based visual editor for this need, but it is a **content** editor. Design-level editing only works if the schema is built for it (theme settings and section blocks, §3). The plan doesn't do that yet. |
| Repo-based media | Partly | Fine for images; wrong for audio and video. |
| No editorial workflow | Holds for content | Design changes should go through Claude branches and previews instead. |
| Stripe Checkout | Holds | Good choice. Square's lack of digital delivery was correctly identified. |
| Worker delivery via R2 signed links | Over-built | Justified at 60+ orders a year, not at 10. |
| Auto-generated licence PDF | Over-built for launch | Nice to have. A filled-in template emailed by Elisa works at this volume. Automating it also locks in licence wording that still has defects. |
| Stripe post-payment invoice | Holds | Cheap and gives schools a proper invoice. |
| D1 for orders and licence numbers | Over-built | Stripe already stores orders. Licence number can be Stripe metadata or a simple counter. |
| Resend | Questionable | Only needed if the Worker sends delivery emails. |
| Kit | Depends | Only if she sends newsletters. Otherwise collect emails into a sheet or Stripe. |
| Worker + Turnstile contact form | Holds | Small and useful. |
| Drop search and member login | Holds | Correct for five products. |
| Pay-by-invoice at launch (P0-03) | Holds, but simplify the mechanism | Elisa can raise invoices from the Stripe dashboard by hand; P3-08 automation is not needed for a handful a year. |

---

## 2. Off-the-shelf equivalents, ranked by total yearly cost

Raz's brief: Wix got too expensive for a business this small, so cost decides this. Below, "total cost" means cash (plan, domain, hosting, CMS seats, audio, add-ons, payment fees) **plus** Raz's maintenance time **plus** Elisa's learning time. Money and time are shown separately, so you can apply your own hourly rate.

### Assumptions behind every number

- **Volume:** about 10 orders a year at about $250, so about A$2,500 of sales (F §1). Card fees are about 1.75% + 30c on most options, so about **A$50/yr** everywhere. Fees that platforms charge on top of that are shown separately.
- **Currency:** AUD including GST where a vendor quotes AUD; USD prices converted at about **1 USD = 1.55 AUD**. Annual billing assumed.
- **Domain:** `.com.au` renewal at Crazy Domains, about **A$20–40/yr**, the same for every option. Builders' "free domain" offers last one year only (see §2d).
- **Email** is covered in §2d and folded into the final totals in §2e.
- **Raz's time:** valued at **A$100/hour** as a placeholder. Swap in your own figure; the ranking barely changes unless it drops below about A$30/hour.
- **Claude for Elisa:** A$0. She shares the Claude plan Raz already pays for (see the note in §4(b) on what sharing means).
- **Prices change often.** Third-party sources disagreed on several of these (sources at the end of this section). Check each vendor's AU pricing page before committing.

### Ranking by total yearly cost (steady state, from year two)

Sorted by the last column. Year one adds the build hours, shown separately. "Cash rank" is the order if Raz's time is counted as free.

| Total rank | Cash rank | Option | Cash / yr (A$) | Tier jumps to watch | Raz's time | Year one at A$100/h | **Later years at A$100/h** |
|---|---|---|---|---|---|---|---|
| 1 | 5 | **Bandzoogle** (Standard or Pro) | ~$320–450 (no transaction fees) | Lite limits the number of tracks; about 56 song samples will likely need Pro | Build 10–20 h; maintenance ~0 | ~A$1,300–2,500 | **~A$350–450** |
| 2 | 6 | **Squarespace** | ~$380–600 (Basic ~A$290 plus a transaction fee on sales; Core-level and above ~A$420–550 with no Squarespace fee) | Basic's fee on digital products; per-file upload caps (audio blocks 160 MB) | Build 10–25 h; maintenance ~0 | ~A$1,400–3,100 | **~A$380–600** |
| 3 | 8 | **Stay on Wix** (Core or the selling plan above it) | ~$500–700 | Storage caps per plan; higher plans for more sales features | ~0 h | ~A$500–700 | **~A$500–700** |
| 4 | 4 | **Framer Basic + Payhip** (Payhip delivers files and takes 5% on its free plan) | ~$310–450 (Framer ~A$190 + Payhip ~A$125 + domain + fees). +~A$370/yr if Raz needs his own editor seat | Basic caps at 30 pages. The site has about 22 non-product pages, so it fits only while the blog stays small; Pro is ~A$560/yr | Build 15–30 h; maintenance ~0.25 h/month | ~A$2,100–3,800 | **~A$600–750** |
| 5 | 1 | **Cheapest viable: static site + free Git CMS + Stripe Payment Links, manual delivery** (Astro on Cloudflare with Pages CMS, Sveltia or Tina Free; Elisa emails a set of private download links and a licence template after each order, about 10 minutes per order) | **~$85–100** (domain + card fees) | None realistic. Cloudflare's free tier covers far more traffic than this site will see | Build 20–40 h; maintenance ~0.5 h/month | ~A$2,700–4,700 | **~A$700** |
| 6 | 7 | **Shopify Basic** + free Digital Downloads app | ~$550–650 | Extra fee if not using Shopify Payments | Build 15–25 h; maintenance ~0.25 h/month | ~A$2,400–3,500 | **~A$850–950** |
| 7 | 9 | **Webflow** (Premium CMS plus an eCommerce plan, or Premium plus Payhip) | ~$600–1,000 | eCommerce Standard charges 2%; the 0% tier is ~US$74/month | Build 20–40 h; maintenance ~0.25 h/month | ~A$2,900–5,300 | **~A$900–1,300** |
| 8 | 2 | **Simplified current plan** (§5: Tina Free with theme fields and section blocks, Stripe Checkout, one small webhook that emails signed R2 links) | ~$85–110 | Tina: a 3rd editor means Team, about US$290/yr (~A$450). Cloudflare Workers Paid (US$5/month) only if dynamic requests pass 100k/day, which won't happen | Build 40–70 h; maintenance ~1 h/month | ~A$5,300–8,300 | **~A$1,300** |
| 9 | 3 | **WordPress block theme + WooCommerce** on AU managed hosting | ~$250–600 (hosting $150–400, optional backup and security plugin $0–150, domain, fees) | Entry hosting plans cap disk space; large package files are better offloaded to R2 | Build 25–50 h; **maintenance 1–3 h/month** (core, plugin and security updates) | ~A$4,000–9,000 | **~A$1,500–4,200** |
| 10 | 2 (tie) | **Full current plan as written** (D1, licence PDFs, invoice automation, Resend, Kit) | ~$85–110 | Same as the simplified plan | Build 100–150 h; **maintenance 2–4 h/month** plus incident response | ~A$12,500–20,000 | **~A$2,500–5,000** |

Notes:

- **Headless alternatives** (Astro or Next with Sanity, Decap, Builder.io or Payload) cost the same cash as ranks 1–2 on free tiers. Sanity and Decap are viable swaps for Tina at the same price. Builder.io's useful visual-editing tiers are paid and change often. Payload needs a server and database (about A$100–300/yr plus patching), so it's dearer than Tina for no gain here.
- **Year one vs later years.** The custom options pay their cost up front in Raz's build hours. After that they're the cheapest in cash, but only the cheapest viable option is also cheap in ongoing time.
- **The ranking flips if you don't count Raz's time.** On cash alone, the three custom options cost about A$100/yr against Wix's ~A$600, and come first.
- **Bandzoogle tops the total ranking but is a poor fit**: it's built for bands selling music, not schools buying licence packages with invoices. Squarespace is the realistic low-cost hosted choice.

### How the custom approach compares on cost

- **Against Wix:** the custom stack saves about **A$500–600/yr in cash** (about A$100 vs about A$600). The full plan as written costs about **A$2,500–5,000/yr more in time** than it saves in cash, so it is the most expensive option on this list if Raz's time is worth anything. Once time is included, the simplified plan costs about twice Wix from year two (about A$1,300 vs A$500–700). Even the cheapest viable option is roughly level with Wix (about A$700). No custom option beats Wix on total cost unless Raz's time is counted at well under A$100/hour or he enjoys the work.
- **Against Squarespace:** Squarespace is about **A$100–200/yr cheaper than Wix**. That's real, but small next to the time cost of any custom build. If the goal is purely "stop overpaying with no effort", Squarespace or Bandzoogle win.
- **Against Framer + Payhip:** close to the cheapest viable option on total cost, with better visual design editing for Elisa but a weak Claude path. Its cost is the per-sale 5% (about A$125/yr) and a page cap.
- **Bottom line:** the cash saving from leaving Wix is about A$500/yr. A custom build is only worth it if Raz's ongoing time stays under about 5 hours a year, or if he treats the time as a hobby and the Claude path as the real benefit. The full plan as written does not meet that bar. The cheapest viable option comes close (about 6 hours a year).

### Is Raz over-complicating this?

**Partly, yes.**

- **The core (Astro + Cloudflare + TinaCMS + GitHub) is not over-complicated** *if* Elisa will really use Claude. It is the only option on the table where both editing paths work well, and it costs nothing to run. A hosted builder makes path (a) better and path (b) close to useless.
- **The commerce layer is over-complicated.** About half the planned work automates a dozen events a year.
- **The process is heavier than the project.** Golden-copy freezes, verbatim diff checks, a six-agent roster and a phase loop are fine for an unattended migration, and they are cheap to run. They become friction once the owner wants to change things. Keep them for migration, then retire them.

### What switching would give and cost

- **Switch to Squarespace (or stay on Wix):** Elisa gets full visual design control today with no developer in the loop, built-in digital downloads, zero maintenance and no bus factor. You give up: Git history, preview branches, the Claude path in any real form, structured show data (prices and facts would be duplicated by hand again), automated licences, and you keep paying a platform roughly A$380–600 a year (15–25% of current site revenue). Squarespace saves only about A$100–200/yr over Wix, so it eases the price problem without solving it.
- **Switch to Framer + a checkout service (Payhip or similar):** best design iteration experience, low maintenance, but two vendors, a 5%-ish checkout cut, and a weak Claude path.
- **Switch to WordPress block theme + WooCommerce:** the most complete "she can restyle it herself" story (Global Styles) plus native downloads, but you inherit patching, and Claude edits are half in Git, half in a database. Only worth it if she rejects the Tina experience after a hands-on trial.

**The deciding question is not technical:** will Elisa use Claude to change her site within the next 6–12 months? If yes, keep the stack and simplify it. If honestly no, and she wants to drag things around herself, Squarespace (or Wix) is the better product for her and this repo is the wrong investment.

---

## 2b. Audio hosting costs

### What the repo plans today

- **Song samples on show pages:** Deliverable D §3.4 says "re-embed Wix audio or hosted MP3 snippets, confirm source files with client". P1-06 downloads audio into `public/uploads` (Tina's repo-based media). That means the samples get **committed to Git and served as Cloudflare Workers static assets**.
- **Purchased packages** (rehearsal and performance tracks, scripts, sheet music, backdrops) go to a **private R2 bucket** `epmusic-deliverables` with signed links (P1-08, P3-04).
- **Videos** (trailers, choreography) stay on YouTube. How choreography videos are delivered to buyers isn't specified anywhere.

Serving samples as Workers static assets costs nothing (static asset requests are free and unlimited), but each file must be **25 MiB or smaller**, and MP3s in Git bloat every clone and every Tina and Claude session. **Recommendation:** put samples in a public R2 bucket on the custom domain and store only the URL in content.

### Audio assumptions

- **Samples:** about 56 songs across five shows (13 + 11 + 10 + 11 + 11). Full songs at 128 kbps run about 3.5 MB each, so **about 200 MB** in total. Using 60-second clips instead cuts this to about 60 MB.
- **Packages:** about 0.5–1 GB of audio and documents across all products. Choreography videos, if delivered as files rather than private YouTube links, are about **1–2 GB each × 4**. Total stored: **about 1 GB without videos, about 5–9 GB with them**.
- **One sample play** transfers about 2 MB on average (people rarely finish a track).
- **Downloads:** 10 orders a year × 1–2 GB, so **10–20 GB a year** in total. Negligible on every option.

Three listening levels:

| Level | Sample plays / month | Bandwidth / month |
|---|---|---|
| Quiet (realistic today) | 500 | ~1 GB |
| Busy (a good year) | 5,000 | ~10 GB |
| Viral (a show gets shared widely) | 50,000 | ~100 GB |

### Cost per year by audio host

| Host | Storage price | Bandwidth price | Quiet | Busy | Viral | Caps and catches |
|---|---|---|---|---|---|---|
| **Workers static assets** (current plan for samples) | Free | Free | $0 | $0 | $0 | 25 MiB per file; files live in Git |
| **Cloudflare R2** (current plan for packages; recommended for samples too) | 10 GB free, then US$0.015/GB-month | **Free egress** | $0 | $0 | $0 | Up to ~A$1/yr even with videos stored. Operation charges only matter at millions of requests |
| **Backblaze B2** | First 10 GB free, then US$6.95/TB-month | Free up to 3× stored data, then US$0.01/GB; free through Cloudflare's CDN | $0 | ~$0–2 | ~$15–20 | Needs a CDN in front for a custom domain |
| **AWS S3** | ~US$0.023/GB-month | First 100 GB/month free (AWS-wide), then ~US$0.09–0.11/GB | ~$0–3 | ~$0–3 | ~$0–30 | Easy to misconfigure; billing surprises if traffic spikes |
| **Bunny Storage + CDN** | ~US$0.01–0.02/GB | ~US$0.01–0.03/GB (Asia-Pacific dearer); US$1/month minimum (unverified) | ~$20 | ~$20 | ~$60–80 | Simple, but a minimum charge for a site that needs none |
| **SoundCloud embeds** | Free 2 hours of uploads; Artist ~US$39/yr (3 h); Artist Pro ~US$99/yr (unlimited) | Free | $0 (clips) or ~$60 (full songs) | same | same | 56 full songs is about 3.3 hours, which needs a paid tier. Adds SoundCloud branding, "related tracks" from other artists, and cookies. Samples only, not packages |
| **Bandcamp embeds** | Free | Free | $0 | $0 | $0 | Creates a public Bandcamp page; samples only. Odd fit for a licensing business |
| **Squarespace** | Included | Included | $0 | $0 | $0 | Audio block files up to 160 MB; digital product files also have a per-file cap (check before relying on it for choreography videos) |
| **Wix** | Included up to the plan's storage cap | Included | $0 | $0 | $0 | Storage caps per plan; this is part of how Wix pushes you up a tier |
| **Bandzoogle** | Included, with track limits per plan | Included | $0 | $0 | $0 | Track limits push you to Pro (rank 4) |
| **Framer, Webflow** | Not built for audio or large downloads | n/a | Use R2: $0 | $0 | $0 | Plan on external hosting either way |
| **WordPress host** | Disk quota per plan | Usually "unmetered" with fair-use limits | $0 | $0 | Risky | Large files strain shared hosting; offload to R2 |

**Audio conclusion:** audio is a non-issue on cost for this site. With R2 (or Workers static assets) it is **A$0 at every realistic level**, including the viral case. That's because Cloudflare doesn't charge for data going out. The only real decisions are keeping MP3s out of Git and confirming how choreography videos get delivered.

---

## 2c. Elisa's learning time, and how hard design iteration will be

Estimates assume someone comfortable with Wix, which she has used for years. "Self-sufficient" means she can make the change without asking Raz.

| Option | Content changes on her own | Design changes on her own | Ongoing design iteration |
|---|---|---|---|
| **Stay on Wix** | 0 h (already knows it) | 0 h | Easy; this is Wix's strength |
| **Squarespace** | 3–6 h | 10–20 h | Easy within its section system; frustrating outside it |
| **Bandzoogle** | 2–4 h | 4–8 h | Easy but limited; musician-style templates |
| **Framer** | 2–4 h | 15–30 h (a designer's tool, close to Figma) | Very good once learned; the best pure-design option |
| **Webflow** | 2–4 h (Editor mode) | 30–60 h (classes, box model) | Hard for a non-designer |
| **WordPress block theme** | 3–6 h | 10–25 h (Site Editor, Global Styles) | Medium; easy to break layouts |
| **Tina, as currently planned** | 1–3 h after a 1-hour walkthrough | Not possible; no design fields | Only via Raz or Claude |
| **Tina with theme fields and section blocks** (§3) | 1–3 h | 1–2 h for colours, fonts, section order and variants | Easy within what's exposed; anything new goes through Claude |
| **Pages CMS, Sveltia or Decap** (cheapest viable) | 1–2 h | Not possible in the editor | Only via Claude |
| **The Claude path** (on any custom option) | 1–2 h of setup with Raz (GitHub account, Claude access) plus 3–5 supervised sessions, about **5–8 h** in total | Same sessions; she describes changes in plain words | Each tweak takes about 10–30 minutes, including waiting for the preview |

**What the Claude learning curve actually involves:**

- **Easy:** describing what she wants, sending screenshots, judging the result on a preview link. She already does this kind of work when briefing a designer.
- **Takes practice:** being specific ("the price on the cards, not the detail page"), always checking previews on her phone, and knowing when a request touches the platform layer and needs Raz.
- **Hidden from her if set up well:** branches, pull requests and merges. Claude handles them; she approves the preview.
- **Ongoing hidden cost:** Raz reviewing the occasional pull request that touches platform files. Claude itself adds nothing while she shares Raz's plan.

### Weighing it all together

| Option | Cash / yr | Raz's time / yr after launch | Elisa learning (one-off) | Design freedom for Elisa |
|---|---|---|---|---|
| Stay on Wix | ~A$600 | ~0 | 0 h | High |
| Squarespace | ~A$400–600 | ~0 | 15–25 h | High within templates |
| Framer + Payhip | ~A$300–450 | ~3 h | 20–35 h | Highest |
| Cheapest viable custom + Claude | ~A$100 | ~6 h | 6–10 h | High via Claude, none in the editor |
| Simplified plan (Tina + Claude) | ~A$100 | ~12 h | 7–11 h | Medium in Tina, high via Claude |
| Full plan as written | ~A$100 | ~25–50 h | 7–11 h | Low in Tina (content only), high via Claude |

**Reading this honestly:**

- If Raz's time is the scarce resource, **Squarespace** is the cheapest real answer, at about A$100–200/yr less than Wix and almost no time.
- If cash is the scarce resource and Raz enjoys the work, the **cheapest viable custom** option wins: about A$100/yr.
- The **full plan as written** loses on every axis except cash.

### Sources (pricing checked 23 Nov 2026; several conflict, so treat as approximate)

[Squarespace pricing (AU)](https://www.expertmarket.com/au/website-builders/squarespace-pricing) · [Squarespace pricing 2026](https://www.websitebuilderexpert.com/website-builders/squarespace/squarespace-pricing/) · [Squarespace audio blocks](https://tutorials.squarespace.com/content/audio) · [Wix pricing (AU)](https://www.expertmarket.com/au/website-builders/wix-pricing) · [Wix pricing 2026](https://www.stylefactoryproductions.com/wix-pricing) · [Tina pricing](https://tina.io/pricing) · [Framer pricing 2026](https://dupple.com/learn/framer-pricing) · [Framer pricing per site](https://allaboutcookies.org/framer-pricing) · [Bandzoogle pricing](https://bndzgl.com/help/articles/363-bandzoogle-pricing) · [Webflow May 2026 pricing](https://webflow.com/blog/simplified-plans-and-updated-pricing-2026) · [Webflow pricing](https://webflow.com/pricing) · [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing) · [Workers limits](https://developers.cloudflare.com/workers/platform/limits) · [Workers static asset limits](https://developers.cloudflare.com/changelog/2025-09-02-increased-static-asset-limits/) · [Backblaze B2 pricing](https://www.backblaze.com/cloud-storage/pricing) · [SoundCloud Artist plan](https://techcrunch.com/2024/12/17/soundcloud-introduces-a-new-cheaper-paid-plan-for-artists) · [SoundCloud pricing](https://soundcloud.com/getstarted/pricing). Earlier figures for Shopify, WordPress hosting and Payhip come from Deliverable E's sources.

---

## 2d. Domain and email

### Domain registration and renewal

- **Where it is today:** `epmusic.com.au` is **registered at Crazy Domains**. Only its DNS is hosted by Wix (nameservers `ns8/ns9.wixdns.net`; Deliverable E §2). Wix does not hold the registration.
- **Renewal price:** Crazy Domains `.com.au` renewals are reported at about **A$17–24/yr**. Its headline promo (A$0.01 for the first year, only with a two-year term) jumps to the normal renewal price in year two. auDA's wholesale fee rose to A$9.50 ex GST on 1 Oct 2026, so expect every registrar's renewal to drift up slightly. The totals below use **A$20–40/yr**.
- **Builders' "free domain":** Wix and Squarespace both include a free domain **for the first year only**, on an annual plan, and `.com.au` is eligible on both. After that it renews at their standard rate, usually higher than a discount registrar. It also puts the registration inside the builder, which makes leaving harder. **Don't take the free domain:** keep registering at Crazy Domains (or any cheaper `.au` registrar) whatever platform is chosen.
- **Eligibility:** `.com.au` needs an ABN. That's already in place; keep the registrant details current.

### Moving the domain away from Wix

Because Wix only hosts the DNS, **there is no domain transfer and no transfer fee.** The steps are:

1. Write down every DNS record in Wix's DNS panel. There should be only web records (no MX records, so there's no email to break).
2. Add the domain to Cloudflare (free plan). Recreate any needed records and add the new site's records.
3. Change the nameservers at Crazy Domains from Wix's to Cloudflare's. Propagation takes up to 24–48 hours. Keep Wix running during this.
4. Disconnect the domain inside Wix, then cancel the Wix plan after about two weeks.

Cost: **A$0**, about 1 hour of Raz's time. This applies to every option except staying on Wix. For a hosted builder you would point records from Cloudflare at it instead of at the Worker.

**If Raz ever wants to move the registration itself** (to a cheaper registrar): `.com.au` transfers are usually free at the gaining registrar. You need the domain's auth code (EPP code) from Crazy Domains, and the licence must be current and not in dispute. Don't assume a transfer adds a renewal year; check the new registrar's terms. There's no reason to do this now.

### Business email at the domain

Today Elisa uses `epmusicmail@gmail.com` and the domain has no email. Prices are per mailbox per year in AUD including GST. A single mailbox is assumed.

| Option | Cost / yr | What she gets | Catches |
|---|---|---|---|
| **Cloudflare Email Routing** → existing Gmail | **A$0** | `hello@epmusic.com.au` (and any other aliases) forwards to the current Gmail inbox | Receive only. To **send** from the domain address, Gmail's "Send mail as" needs an SMTP relay (a free tier from a transactional email service works). Needs DNS on Cloudflare, which every option except Wix will have |
| **ImprovMX** → existing Gmail | A$0 (free tier); about A$140/yr for paid plans that include sending | Same as above | Free tier is limited in aliases and domains |
| **iCloud+ custom domain** | **~A$18** (50 GB plan, A$1.49/month) | A real mailbox in Apple Mail, with a few addresses per domain | Best if she already uses Apple devices; confirm the feature is available in Australia |
| **Zoho Mail** (Forever Free or Mail Lite) | A$0–~A$25 | Real mailbox, web and mobile apps | The free plan has no IMAP and no desktop client support |
| **Fastmail** | ~A$95–110 | Excellent mailbox, aliases and calendar | Paid only |
| **Google Workspace Business Starter** | **~A$131** (annual) to ~A$156 (monthly) | Gmail she already knows, plus Drive and Calendar on the business domain | Moving her existing Gmail history takes a migration step |
| **Microsoft 365 Business Basic** | ~A$139–146 (after the July 2026 price rise) | Outlook mailbox plus Teams and OneDrive | No advantage here unless she prefers Outlook |

**Do any platforms bundle email?**

- **Squarespace** includes Google Workspace free for the first year on annual plans, then charges Google's rate (about A$131+/yr).
- **Wix** resells Google Workspace at roughly Google's price; it has no free mailbox.
- **AU WordPress hosts** (VentraIP and similar) usually include basic cPanel mailboxes in the hosting price. That's a genuine bundle, but it's lower quality than Gmail.
- **Shopify** offers email forwarding for domains it manages, not mailboxes.
- **Framer, Webflow, Bandzoogle and the custom stack** include no email. The custom stack's DNS on Cloudflare gives free forwarding.

**Recommendation:** use Cloudflare Email Routing to her existing Gmail and set up Gmail "Send mail as" through a free SMTP relay: **A$0**. If she wants a separate business inbox, iCloud+ (~A$18) is the cheapest real mailbox. Google Workspace (~A$131) is worth it only if she wants business Drive and Calendar too.

---

## 2e. Revised yearly totals with domain and email

Steady state (year two on), at A$100/hour for Raz's time. The §2 totals already included the domain and about A$50 a year of card fees on licence sales. This table makes the domain line explicit and adds email.

- **Domain:** A$20–40 for every option, kept at Crazy Domains. Taking a builder's "free" domain saves about A$20–40 in year one, then usually renews higher, so it isn't counted.
- **Email, recommended setup:** Cloudflare Email Routing to her existing Gmail, A$0, for every option with DNS on Cloudflare. Wix keeps its own DNS if she stays, so the Wix row assumes either forwarding set up in Wix's DNS (A$0) or Google Workspace bought through Wix (about A$131).
- **Email, if she wants a real business inbox:** add about A$18 (iCloud+) to A$131 (Google Workspace) to any row. That's the same on every platform except WordPress, where most AU hosts include basic mailboxes, and Squarespace, which bundles Workspace free for year one only.

| Option | Domain | Email (forwarding) | Email (Workspace) | **Total / yr, forwarding** | **Total / yr, Workspace** |
|---|---|---|---|---|---|
| Bandzoogle | A$20–40 | A$0 | +A$131 | **~A$350–450** | **~A$480–580** |
| Squarespace (Core-level) | A$20–40 | A$0 | +A$131 (bundled year one only) | **~A$420–600** | **~A$550–730** |
| Stay on Wix | A$20–40 | A$0 | +A$131 (resold by Wix) | **~A$500–700** | **~A$630–830** |
| Framer + Payhip | A$20–40 | A$0 | +A$131 | **~A$600–750** | **~A$730–880** |
| Cheapest viable custom | A$20–40 | A$0 | +A$131 | **~A$700** | **~A$830** |
| Shopify Basic | A$20–40 | A$0 | +A$131 | **~A$850–950** | **~A$980–1,080** |
| Webflow | A$20–40 | A$0 | +A$131 | **~A$900–1,300** | **~A$1,030–1,430** |
| Simplified current plan | A$20–40 | A$0 | +A$131 | **~A$1,300** | **~A$1,430** |
| WordPress + WooCommerce | A$20–40 | A$0 (host mailbox included) | +A$131 if she prefers Gmail | **~A$1,500–4,200** | **~A$1,630–4,330** |
| Full current plan as written | A$20–40 | A$0 | +A$131 | **~A$2,500–5,000** | **~A$2,630–5,130** |

**What this changes:** nothing in the ranking. Domain and email cost the same on every option if the domain stays at Crazy Domains with DNS on Cloudflare. The only way they add cost is taking a builder's bundled domain or mailbox, which is free in year one and then renews at full price.

### Sources for 2d–2e (checked 23 Nov 2026; approximate)

[Crazy Domains .com.au pricing (Cybernews)](https://cybernews.com/best-domain-registrars/best-australia-domain-registrars/) · [Crazy Domains .com.au (domainoffer)](https://domainoffer.net/tld/com.au/crazydomains) · [auDA wholesale pricing](https://auda.org.au/registrar-resources/wholesale-au-domain-pricing) · [auDA transfer guidance](https://www.auda.org.au/au-domain-names/domain-name-help/transfer-name-different-registrant) · [Wix free domain](https://www.wix.com/blog/does-wix-offer-free-domains) · [Squarespace free domain](https://domains.squarespace.com/free-domain-and-website) · [Google Workspace AU pricing](https://workspace.google.com/intl/en_au/pricing/) · [Microsoft 365 July 2026 price rise (Telstra)](https://www.telstra.com.au/small-business/online-support/business-software/microsoft-365-price-rise) · [iCloud+ pricing](https://support.apple.com/en-au/108047) · [iCloud custom email domain](https://support.apple.com/en-gb/102540). ImprovMX, Zoho and Fastmail figures are from general knowledge and not re-checked this session; verify before relying on them.

---

## 3. Platform first, design later

### Does the current plan separate them?

**Not enough.** The intent is there (tokens file, components take props, no hard-coded copy), but:

- Tokens are named after one design direction (`curtain`, `spotlight`, `stage-blue`) rather than roles. Swapping to Familiar's teal means `--color-curtain: teal`, which is confusing for Claude and for Elisa.
- The seven mockups each carry their own inline CSS and fonts. They differ in structure, not only colour: Front Office has a comparison table, Show Finder a filter UI, Playbill a dark scheme, Classroom index cards. A tokens file alone can't switch between them.
- Phase 2 builds components to one mockup, so the first design choice gets baked into component markup.
- Pages are fixed templates (Deliverable D section order). Elisa can't reorder, add or remove sections without code.
- The design direction is a Phase 0 blocker, so the platform can't start without it.

### How to set it up

Three layers, each in one place:

1. **Platform layer (locked, Raz owns):** `astro.config.mjs`, `wrangler.jsonc`, `src/pages/api/`, `src/pages/dl/`, `src/lib/`, `tina/config.ts` field removals and renames, CI config, redirects. Changes need Raz's review.

2. **Theme layer (open, Elisa and Claude own):**
   - `content/theme/theme.json`: semantic tokens only. Roles, not brand names: `color.surface`, `color.surface-alt`, `color.text`, `color.text-muted`, `color.accent`, `color.accent-contrast`, `color.highlight`; `font.display`, `font.body` (chosen from a whitelist of self-hosted fonts); `radius`, `shadow`, `density` (compact or roomy), `heading.case` (as-is or lowercase, for the Familiar look).
   - The build turns `theme.json` into `src/styles/tokens.css` (CSS custom properties). Components use only these variables. One source of truth that both Tina and Claude can edit.
   - `src/themes/<name>/theme.css` for anything tokens can't express (a graph-paper background, a ticket-stub price tag). Each mockup becomes a theme folder. One theme is active, chosen in settings.
   - Preview-only theme switch (for example `?theme=familiar` on preview deploys) so Elisa can compare directions on her real content side by side.

3. **Content and structure layer (open, Elisa owns):**
   - Collections as planned: musicals, reviews, team, posts, settings.
   - Pages built from **section blocks** in Tina (`hero`, `founder`, `trust-bar`, `musical-grid`, `testimonials`, `rich-text`, `enquiry`, `video`, and so on). Each block has a `variant` select (for example `musical-grid: cards | table | posters`). Each variant is one Astro component reading the same props.
   - Elisa can reorder, add and remove sections and pick variants in Tina. Claude adds new variants on request.
   - Persona rules become **warnings in a check**, not hard stops, unless Elisa decides she wants them enforced. It is her business.

**Build to a skeleton theme first.** A deliberately plain theme (system fonts, greys, one accent) that is accessible and complete. Every page, the editor and deploys work end to end on it. Then port two mockups (Familiar, as the least-risk option, plus her favourite) as themes and let her choose by looking at real pages. P0-01 stops being a blocker and becomes a Phase 3 activity.

---

## 4. Two editing paths for the client

### (a) WYSIWYG editor: can TinaCMS do design-level edits?

**Out of the box, no.** Tina edits fields defined in `tina/config.ts`. Deliverable E said it plainly: "these are content editors … not drag-and-drop page builders." As currently planned (editable hero, cards, fact panel, inclusions, reviews, team, page text), Elisa could change words, prices and images and nothing visual.

**With the schema in §3, partly yes.** Tina supports:

- A `theme` singleton with colour-picker fields, select fields for fonts and density, toggles for options. She changes the accent colour, saves, and the site rebuilds in that colour.
- **Blocks** (lists of section templates), so she can reorder and add sections and choose layout variants from the sidebar, with the visual preview updating.

That covers roughly: palette, typography choice, spacing feel, section order, section layout variant. It does not cover: new layouts, new components, fine positioning, or anything not anticipated by a field. Those go through Claude. Be honest with her about this split before she invests time in Tina.

Expect the React-free Astro visual editing to have rough edges (F §6 already says so). Prove it in week one on the skeleton; if a region misbehaves, sidebar forms still work and nothing about the content changes.

### (b) Claude: is the repo Claude-friendly?

| Requirement | Current state | Needed |
|---|---|---|
| Clear `CLAUDE.md` | Clear, but written for build agents migrating a frozen design | Add an **owner mode** section: what Elisa can freely change (theme, sections, copy), what to ask Raz about (platform paths), and how to work (branch, preview, PR). Scope "copy is verbatim" and "design locked" to migration tasks only. |
| Tokens in one place | Planned as `tokens.css` generated from A's JSON | `content/theme/theme.json` as the single source, semantic names, edited by both Tina and Claude |
| Preview deploy per change | Mentioned in E; not wired into the build plan | Cloudflare Workers Builds with preview URLs for every non-production branch, from day one |
| Guardrails | Agent "never do" lists only | Branch protection on `main` (PR plus passing checks); `CODEOWNERS` making Raz a required reviewer for platform paths; CI checks: build, `tinacms build`, link check, axe, and a "platform files touched" label; theme and content PRs can merge without Raz |
| Docs agree with each other | No (Wix references in README, A, B, D) | Fix before any agent runs |

### What her Claude workflow looks like in practice

1. Elisa opens Claude (the desktop app's Code tab or Claude Code on the web, connected to the GitHub repo). No local install, no terminal.
2. She types what she wants, in plain words, with a screenshot if helpful: "Make the musical cards look more like index cards, and put the Christmas show first."
3. Claude reads `CLAUDE.md` (owner mode), works on a new branch, edits `theme.json`, a theme CSS file or a section variant, and reorders the musicals list.
4. Claude pushes; Cloudflare builds a preview URL in a couple of minutes; Claude gives her the link.
5. She checks it on her phone and laptop and asks for tweaks. Repeat.
6. When happy, Claude opens a pull request. Checks run. If only theme or content files changed, she (or Claude on her say-so) merges and it goes live. If a platform file changed, the PR waits for Raz.
7. Undo is "go back to how it was last Tuesday": Claude reverts the commit.

Two friction points to plan for: she needs a GitHub account (TinaCloud and Claude both need it anyway), and concurrent edits (Tina saving to `main` while a Claude branch changes the same file) can conflict. The second is rare and Claude can resolve it, but tell her "don't edit the same page in Tina while Claude is working on it".

**Claude account:** Elisa will share the Claude plan Raz already pays for, so the Claude path costs A$0 in the totals. Two practical points: on a shared account, each of them can see the other's chats and projects, and Anthropic's individual plans are meant for one person. If either point matters, the cost to budget for is her own Pro seat.

---

## 5. Recommendation

**Keep the core stack, cut it down to the cheapest viable version, and reorder the plan.** Cost is the main driver, so the target is about A$100 a year in cash (domain plus card fees; Claude is already paid for) and no more than about 1 hour a month of Raz's time. Specifically:

1. **Keep** Astro, Cloudflare Workers, TinaCMS (Free), GitHub, Stripe. Tina Free costs the same as Pages CMS or Sveltia, and it's the only one of the three that can expose theme fields with a visual preview.
2. **Launch with manual commerce.** Use a Stripe Payment Link (or Checkout) for each product, with prices taken from the catalogue. Stripe sends receipts and post-payment invoices. Elisa raises school invoices by hand from the Stripe dashboard. Perusal credit is a manual promo code. For delivery, Elisa emails a fixed set of private R2 links and a licence template: about 10 minutes an order, under 2 hours a year. Add one small webhook that emails signed links only if this becomes a chore. Defer D1, auto-generated licence PDFs, amended licences and invoice-request automation, probably forever at this volume. Drop Resend. Keep Kit only if she sends newsletters.
3. **Audio:** put song samples in a public R2 bucket and keep MP3s out of Git. It costs A$0 at any realistic level of listening.
3b. **Domain and email:** keep the registration at Crazy Domains and move only the nameservers (no transfer, A$0). Forward `@epmusic.com.au` to her Gmail with Cloudflare Email Routing (A$0).
4. **Set a time budget.** Raz logs maintenance time for the first year. If it runs above about 1 hour a month, switch to Squarespace. The content audit, SEO checklist and structured show data all carry over.
5. **Rewrite the rules** into a locked platform layer and an open theme and content layer. Retire the verbatim-copy rule after migration.
6. **Add the theme layer and section blocks** to the Tina schema before building components.
7. **Remove the design direction as a Phase 0 gate.** Build on a skeleton theme.
8. **Clean up the docs** so no file still says Wix is retained.

**Switch instead** if the answer to "will Elisa use Claude within a year?" is no, or if Raz doesn't want to spend 20–40 hours building it. In that case go to Squarespace, the cheapest hosted option that fits a licensing shop (about A$400–600/yr, near-zero time), and archive this repo's plan. The content audit and SEO checklist still transfer.

### Platform-first build sequence

| Step | What | Done when |
|---|---|---|
| 0 | Decide commerce scope, owner-mode rules, whether she wants section blocks. Fix the docs. Accounts: GitHub org, Cloudflare, TinaCloud (Stripe can wait). | Decisions logged; README, A, B, D no longer mention Wix as the target |
| 1 | Scaffold Astro + Cloudflare Workers Builds with preview URLs per branch; branch protection, `CODEOWNERS`, CI (build, link check, axe). | A PR gets a working preview URL and required checks |
| 2 | Content model in `tina/config.ts`: collections, `theme` singleton, page section blocks. Migrate content verbatim (golden checks used here, then retired). Images in repo; audio in public R2; video stays on YouTube. | All content validates; `tinacms build` passes |
| 3 | Structural components and section variants using semantic tokens only; skeleton theme; all pages and redirects. | Every route renders at 390, 768, 1280px; axe clean |
| 4 | Tina visual editing wired and proven on the skeleton; walkthrough with Elisa. | She changes a price, a review, the accent colour and a section order herself, and sees it live |
| 5 | Port Familiar plus her favourite mockup as themes; preview theme switch; she chooses and iterates. | Design chosen by looking at real pages |
| 6 | Claude onboarding: owner-mode `CLAUDE.md`, a one-page "how to ask Claude" guide, one supervised session. | She ships one design change through a Claude PR on her own |
| 7 | Stripe Payment Links per product, a manual delivery email template and the licence template. Contact form, SEO checklist, redirects. | One real purchase and refund end to end; Elisa sends the delivery email herself |
| 8 | Launch: nameservers to Cloudflare, Cloudflare Email Routing to her Gmail, keep Wix two weeks, cancel. | Wix cancelled; mail to the domain address reaches her Gmail |

---

## Decisions needed from Raz before any code changes

1. Accept the "Elisa will use Claude" premise, or reopen the Squarespace and Wix option?
2. Approve cutting Phase 3 to manual commerce at launch (Payment Links, manual delivery, no D1, no licence PDFs, no Resend)?
3. Approve rewriting `CLAUDE.md` and the agent rules into platform (locked) and owner (open) layers?
4. Approve adding a `theme` singleton and section blocks to the planned Tina schema?
5. Approve reordering `BUILD_STATUS.md` to the sequence above, with P0-01 moved out of Phase 0?
6. **Decided (23 Nov 2026):** time budget of about 1 hour a month of Raz's maintenance, with Squarespace as the fallback if it's exceeded. Claude cost settled: Elisa shares Raz's plan, A$0.
