# Deliverable E — Platform Options: Hosting, Editing & Payments

**Status:** decided 23 Nov 2026: Option A with **Stripe** (not Square) and **TinaCMS** as the editor. See [`F-build-plan.md`](F-build-plan.md) §1. The options below are kept as the research record.

**Original status:** options for decision (researched 23 Nov 2026). This document **changes three ground rules in the earlier deliverables**: (1) leave Wix, (2) payment processor is open (Square preferred), (3) the client needs a WYSIWYG-style editor for content. Once an option is chosen, Deliverables A, B and D get updated to match. Until then, D's "rebuild inside Wix" recommendation is superseded.

---

## 1. Requirements (as briefed)

| # | Requirement | Source |
|---|---|---|
| R1 | Leave Wix (commercial terms) | You |
| R2 | Prefer self-hosted and managed through Claude; open to other options | You |
| R3 | Domain registered at Crazy Domains; use that if it helps | You |
| R4 | Payment processor open; Square preferred | You |
| R5 | Client edits her own content in a visual (WYSIWYG-style) editor, without needing Claude for routine updates | You |

**Requirements the current site adds** (from the Phase 1 audit; easy to overlook in a re-platform):

| # | Requirement | Why it matters |
|---|---|---|
| R6 | **Automatic digital delivery** of each package (script PDF, editable Word script, rehearsal and performance MP3s, sheet music, backdrops, cover art) after payment | Wix Stores does this today. Many alternatives don't (see §4). |
| R7 | **Pay-by-invoice / bank-transfer path** for schools | The current product pages offer it, and schools often pay against a purchase order. |
| R8 | Performing Rights Licence issued after purchase ("this will be emailed to you after purchase") | Probably manual today. Decide whether to keep it manual or automate it. |
| R9 | Add-on products: $35 extra licence, $50 perusal script (credited against a later purchase), $100 choreography videos | These need to be sellable, and the perusal credit needs a manual or coupon mechanism. |
| R10 | Contact form, mailing-list signup, 5 blog posts, site search | Each one needs a non-Wix replacement. |
| R11 | Keep existing URLs or 301-redirect them | Inbound press links and existing search rankings depend on them (see the SEO checklist). |

## 2. Facts that shape the decision

- **DNS is currently hosted by Wix, not Crazy Domains.** The nameservers are `ns8/ns9.wixdns.net`, and `www` points to `cdn3.wixdns.net` (checked live). The domain is *registered* at Crazy Domains, but its DNS is managed in Wix. The cutover is a nameserver change made at Crazy Domains.
- **The domain has no MX records.** The business uses `epmusicmail@gmail.com`, so moving DNS carries **no email-outage risk**.
- **Cloudflare Registrar doesn't appear to accept `.com.au`.** I found an open feature request (last active June 2026) but no confirmation it has shipped ([Cloudflare community](https://community.cloudflare.com/c/application-performance/registrar-feature-request/100)). **Recommendation:** keep the registration at Crazy Domains and point the nameservers at Cloudflare's free DNS. Crazy Domains' own shared hosting adds nothing the options below need.
- **Square Online doesn't deliver digital files automatically.** Fulfilment is the seller's job: send a link manually, or use an add-on such as SendOwl ([Square community](https://community.squareup.com/t5/Feature-Requests/Automatic-Fulfilment-of-Digital-Products-Downloads/idi-p/806714), [Square help](https://squareup.com/help/au/article/6876)). **Choosing Square therefore means building delivery or adding a tool.** This is the single most important technical finding.
- **Wix has no full-site export.** Products and orders export as CSV. Blog export is unreliable, but there are only 5 posts and the Phase 1 crawl already captured them. Product files, images and audio must be downloaded manually ([Hostinger](https://www.hostinger.com/ca/tutorials/wix-to-wordpress), [Wix Studio forum](https://forum.wixstudio.com/t/full-content-portability-and-export-capabilities/78729.md)). Either way the design is a rebuild, which is already the plan.
- **Card surcharging ends in Australia on 1 Oct 2026**, so processor fees can't be passed on to schools as a surcharge ([Square AU](https://squareup.com/help/au/en/article/8680-preparing-your-business-for-end-of-card-surcharging)). The fee differences below come straight out of margin.
- **Lemon Squeezy is excluded.** It's being folded into Stripe Managed Payments, and one source reports a shutdown and closed sign-ups ([Lemon Squeezy 2026 update](https://www.lemonsqueezy.com/blog/2026-update), [Checkout Page](https://checkoutpage.com/tools/lemon-squeezy-fee-calculator)). Merchant-of-record services also put *their* name on the tax invoice, which is awkward for schools.

## 3. The options

### Option A: Static site + Git-based CMS + Cloudflare, managed with Claude (recommended)

```
 Client (browser)  ──edits──▶  Pages CMS / Sveltia CMS ──commits──┐
 You + Claude Code ──PRs────▶  GitHub repo (Astro site + content) ◀┘
                                     │ auto-deploy on every commit
                                     ▼
                     Cloudflare (static hosting + Workers + R2 files)
                       │ "Buy" button            ▲ payment webhook
                       ▼                         │
                Square hosted checkout  ─────────┘  → Worker emails expiring
                                                      download links (R2) and
                                                      notifies Elisa to issue licence
```

- **Site:** Astro static site. Each musical is a structured content entry (title, ages, duration, roles, songs, price, synopsis, song list, reviews), so cards, fact panels and prices can't drift out of sync. That fixes Phase 1 flags #2–5 at the source.
- **Hosting:** Cloudflare Workers static assets. Static requests are free and unlimited, and Cloudflare now steers new projects to Workers over Pages ([Cloudflare docs](https://developers.cloudflare.com/pages/functions/pricing/), [migration guide](https://developers.cloudflare.com/workers/static-assets/migrate-from-pages/)). Every branch gets a preview URL, so the client can approve changes before they go live.
- **Client editing (R5):** a Git-based CMS that writes to the same repo Claude works in, so there's one source of truth and full undo history:
  - **Pages CMS** (free, MIT-licensed, hosted editor at app.pagescms.org). Simplest setup and mobile-friendly ([pagescms.org](https://pagescms.org/), [dev.to review](https://dev.to/meldiron/i-found-perfect-cms-after-years-of-trial-and-error-2nb8)). **Default pick.**
  - **Sveltia CMS** (free, a modern rewrite of Decap/Netlify CMS). More polished UI, and its login runs on a small Cloudflare Worker ([GitHub](https://www.GitHub.com/sveltia/sveltia-cms), [auth worker](https://www.github.com/sveltia/sveltia-cms-auth)).
  - **TinaCMS** (click-to-edit directly on the live page, the closest to a Wix feel; free tier for 2 users, paid tiers about US$24–29/month) ([tina.io/pricing](https://tina.io/pricing)). More integration complexity.
  - **CloudCannon** (best-in-class visual editor, about US$55/month) ([pricing](https://cloudcannon.com/pricing)). Only worth it if the client rejects the free editors.
  - **Expectation to set:** these are *content* editors (text, images, prices, reviews, blog posts inside fixed layouts), not drag-and-drop page builders. That protects the design system. New page types go through you and Claude.
- **Payments (R4, R6):** Square Checkout API payment links per product. A Cloudflare Worker listens for Square's `payment.updated` webhook (status `COMPLETED`), confirms the order via RetrieveOrder, then emails the buyer **time-limited download links** to files stored privately in Cloudflare R2 ([Square developer forum](https://developer.squareup.com/forums/t/which-webhook-event-will-use-after-payment-received-for-payment-link/22282), [Checkout API](https://developer.squareup.com/docs/checkout-api?preview=true)). Elisa gets a "new order: issue licence for {school}" email (R8 stays manual unless automated later). The invoice path (R7) runs through **Square Invoices**, with the same dashboard and bank-transfer option as today.
- **Forms, mailing list, search (R10):** a contact form posting to a Worker (Turnstile spam check, emails the Gmail inbox); a mailing list on a free-tier provider (e.g. MailerLite or Buttondown; exported from Wix contacts); Pagefind for static site search.
- **Who runs it:** Claude builds and maintains code through PRs to the repo; the client edits content herself.
- **Running cost:** about **$0/yr** in platform fees on free tiers (Cloudflare, GitHub, Pages CMS, transactional email), plus Square's 2.2% per online sale ([Square AU fees](https://squareup.com/au/en/payments/our-fees)). Domain renewal stays at Crazy Domains.
- **Risks and trade-offs:** the delivery Worker is custom code (about 200–400 lines, owned by you). Its failure modes (webhook missed, email bounced) need a retry path and an admin "resend links" step. The client needs a GitHub account for Pages CMS or Sveltia. Square's order-ID quirks in webhooks need care ([forum](https://developer.squareup.com/forums/t/order-state-checkout-api-webhooks/7769)).

**A-variant: swap Square for Stripe.** The architecture is identical and only the checkout and webhook change. Stripe Checkout's `checkout.session.completed` webhook is cleaner to build on. Fees are 1.7% + A$0.30 versus Square's 2.2% ([Stripe AU via Wise](https://wise.com/au/blog/stripe-fees)): on a $250 package, **$4.55 vs $5.50**. Stripe Invoicing is a separate paid add-on, while Square Invoices are included. **Pick Square** if Elisa values one dashboard for invoices and in-person card payments at workshops. **Pick Stripe** if developer robustness matters more. Either is a sound choice.

**A-lite: let a digital-delivery service handle checkout.** Keep the same static site and CMS, but the Buy buttons go to **Payhip** (free plan, 5% fee plus Stripe/PayPal processing; delivery, receipts and coupons built in) ([Payhip pricing](https://sellfy.com/blog/payhip-pricing/)) or **SendOwl** (about US$39/month, no per-sale cut) ([FrontDesk review](https://frontdeskreview.com/software/digital-product-sales/sendowl/)). There's **no custom fulfilment code**, which makes this the fastest to launch. However, it **doesn't use Square**, costs the most per sale, and adds another vendor. Good as a launch stop-gap with a planned move to Option A later.

### Option B: WordPress + WooCommerce on Australian managed hosting

- WordPress block editor (the most familiar WYSIWYG for a non-technical owner), with WooCommerce for the store. WooCommerce has **built-in downloadable products**, so R6 needs no custom code.
- **Payments:** the official Square for WooCommerce plugin supports Australia ([WooCommerce](https://woocommerce.com/products/square/)), but recent reviews report disconnection and sync problems. Stripe for WooCommerce is the more common pairing.
- **Hosting:** AU shared or WordPress hosting (VentraIP from about A$3–10/month entry, more for managed tiers) ([whtop listing](https://www.whtop.com/plans/ventraip.com.au/83540), [VentraIP](https://ventraip.com.au/wordpress-hosting/)). Crazy Domains also sells WordPress hosting, but it has no advantage here.
- **Trade-offs:** an ongoing **plugin, core and security patching burden**, and worse Core Web Vitals out of the box. Claude can manage it over SSH/WP-CLI, but changes live in a database rather than Git, so "managed via Claude" is weaker: there are no PR reviews, previews or clean rollbacks. The client can also break the layout in the block editor.
- **Running cost:** about A$150–300/yr hosting, plus processor fees, plus any premium plugins.

### Option C: Hosted e-commerce platform (benchmark only)

- **Shopify Basic:** A$42/month billed annually, cards 1.75% + 30¢, and an extra 2% if you use a non-Shopify processor such as Square ([shopify.com.au/pricing](https://www.shopify.com.au/pricing), [Wise](https://wise.com/au/blog/shopify-pricing-australia)). Digital delivery needs an app.
- Squarespace and Webflow sit in the same category.
- These swap one commercial platform for another, which conflicts with R1 and R2. They're included only so the client can see the comparison.

## 4. Comparison

| | **A: Static + Git CMS + Cloudflare + Square** | **A-lite: Static + Payhip** | **B: WordPress + WooCommerce** | **C: Shopify** |
|---|---|---|---|---|
| Leaves Wix's commercial model (R1) | ✅ | ✅ | ✅ | ❌ (another platform subscription) |
| Self-hosted / managed via Claude (R2) | ✅✅ Git + PRs + previews | ✅ site; ❌ store | ⚠️ SSH/WP-CLI, database state | ❌ |
| Uses Square (R4) | ✅ | ❌ Stripe/PayPal only | ✅ (plugin quality concerns) | ⚠️ +2% fee |
| Client WYSIWYG (R5) | ✅ form-based rich text; TinaCMS for on-page editing | ✅ same | ✅✅ block editor | ✅✅ |
| Automatic file delivery (R6) | ⚠️ custom Worker (built once) | ✅ built-in | ✅ built-in | ⚠️ app |
| Invoice/EFT for schools (R7) | ✅ Square Invoices | ⚠️ manual, outside Payhip | ✅ plugin or manual | ⚠️ manual/app |
| Performance & SEO | ✅✅ | ✅✅ | ⚠️ needs tuning | ✅ |
| Ongoing maintenance | Low (no server, no plugins) | Low | **High** (patching) | Low |
| Build effort | Medium (delivery Worker) | **Low** | Medium | Low–medium |
| **Illustrative annual cost\*** | **≈ $363** | ≈ $1,124 (free plan) / ≈ $977 (Plus) | ≈ $513–663 | ≈ $811 |

\*Assumes **60 orders/yr at an average of $275 (≈ $16,500 revenue)**. That volume is a placeholder: replace it with the client's actual Wix order history. Figures are processor fees plus platform fees only; the domain renewal is excluded and the same for every option. Square online 2.2%; Stripe 1.7% + $0.30; Payhip 5% (free) or $29/month + 2% (Plus), plus Stripe; Shopify $42/month annual plus Shopify Payments; WordPress hosting A$150–300/yr plus Square. For reference, Wix today is roughly $29–33/month for Core before payment fees; sources disagree on the AUD figure ([Wix blog](https://www.wix.com/blog/how-much-is-a-wix-website), [Expert Market AU](https://www.expertmarket.com/au/website-builders/wix-pricing)).

## 5. Recommendation

**Option A: Astro on Cloudflare, Pages CMS for the client, Square Checkout with a delivery Worker and Square Invoices.**

- It is the only option that satisfies R1, R2, R4 and R5 together, and it is the cheapest to run.
- Every change, whether Claude's or the client's, is a Git commit with a preview URL and one-click rollback. That is the strongest form of "managed via Claude".
- Structured musical entries remove the content-drift problems the audit found.
- The one real build risk (digital delivery) is contained to a single Worker, and the A-lite route (Payhip) can **bridge it** if launch timing matters more than using Square on day one.

**If the client finds Pages CMS too plain** after a hands-on trial, switch the editor to TinaCMS. The site and content model stay the same, so this is a low-cost pivot.
**Choose Option B instead only if** the client strongly prefers a WordPress-style page builder and accepts the patching overhead.

## 6. Account ownership (recommended regardless of option)

The client should own every account, with you (and Claude, through your access) added as collaborators: Crazy Domains (registrar), Cloudflare (DNS, hosting, R2), GitHub (an organisation owning the repo), Square, and the mailing-list provider. That avoids lock-in to you and makes a future handover trivial. The repo currently sits under your account (`rdaswav/epmusic`); plan to transfer it to a client-owned GitHub organisation before launch.

## 7. Wix exit checklist (applies to every option)

1. Export from Wix: products CSV, **orders CSV** (needed for the volume assumption above), **contacts/mailing-list subscribers**, and form submissions.
2. Download every **digital product file** attached to the 11 Wix Stores products, the PDFs under `/_files/ugd/` (URLs in Phase 1 §9), song-sample audio, and original-resolution images from the Media Manager.
3. Build and test the new site on a Cloudflare preview URL, including a real purchase end-to-end.
4. Add Cloudflare DNS for the domain, then **change the nameservers at Crazy Domains** from `ns8/ns9.wixdns.net` to Cloudflare's. No email records exist, so there's nothing else to migrate.
5. Add the 301s for any changed URLs (`/contact-8` → `/contact`, etc.) and keep `/product-page/*` paths redirecting to the new product or buy pages.
6. Keep Wix live (unpublished but paid) for about 2 weeks as a fallback, then cancel the plan.

## 8. Questions for the client before finalising

1. **Order volume and mix** last 12 months (from the Wix orders export). This firms up the cost table and confirms whether Payhip's 5% is tolerable as a bridge.
2. **ABN / GST registration**: do schools need a GST tax invoice? This affects receipt and invoice templates.
3. **Performing Rights Licence**: keep it manual (Elisa emails it), or auto-generate a PDF with the school name on purchase?
4. **In-person payments** at workshops? If yes, that favours Square (one dashboard).
5. Is a **GitHub login** acceptable for the client, or does she need email-only login? (If email-only, test Pages CMS collaborator invites first, or choose CloudCannon or TinaCMS.)
6. Mailing-list size and current provider (Wix Email Marketing?).

---

**Sources** (accessed 23 Nov 2026): [Square AU fees](https://squareup.com/au/en/payments/our-fees) · [Square fee help](https://squareup.com/help/au/en/article/5068-what-are-square-s-fees) · [Square surcharging change](https://squareup.com/help/au/en/article/8680-preparing-your-business-for-end-of-card-surcharging) · [Square digital items](https://squareup.com/help/au/article/6876) · [Square digital fulfilment thread](https://community.squareup.com/t5/Feature-Requests/Automatic-Fulfilment-of-Digital-Products-Downloads/idi-p/806714) · [Square SendOwl app](https://squareup.com/au/en/app-marketplace/app/sendowl) · [Square Checkout API](https://developer.squareup.com/docs/checkout-api?preview=true) · [Square webhook forum](https://developer.squareup.com/forums/t/which-webhook-event-will-use-after-payment-received-for-payment-link/22282) · [Stripe fees AU (Wise)](https://wise.com/au/blog/stripe-fees) · [Stripe pricing](https://stripe.com/zh-cn-au/connect/pricing) · [Cloudflare Pages pricing](https://developers.cloudflare.com/pages/functions/pricing/) · [Cloudflare Workers migration](https://developers.cloudflare.com/workers/static-assets/migrate-from-pages/) · [Cloudflare registrar requests](https://community.cloudflare.com/c/application-performance/registrar-feature-request/100) · [Pages CMS](https://pagescms.org/) · [Sveltia CMS](https://www.GitHub.com/sveltia/sveltia-cms) · [Sveltia auth](https://www.github.com/sveltia/sveltia-cms-auth) · [TinaCMS pricing](https://tina.io/pricing) · [CloudCannon pricing](https://cloudcannon.com/pricing) · [LogRocket Git CMS review](https://blog.logrocket.com/9-best-git-based-cms-platforms) · [Payhip pricing (Sellfy)](https://sellfy.com/blog/payhip-pricing/) · [SendOwl (FrontDesk)](https://frontdeskreview.com/software/digital-product-sales/sendowl/) · [Lemon Squeezy 2026 update](https://www.lemonsqueezy.com/blog/2026-update) · [WooCommerce Square](https://woocommerce.com/products/square/) · [VentraIP WordPress](https://ventraip.com.au/wordpress-hosting/) · [Shopify AU pricing](https://www.shopify.com.au/pricing) · [Wix pricing](https://www.wix.com/blog/how-much-is-a-wix-website) · [Wix export limits](https://forum.wixstudio.com/t/full-content-portability-and-export-capabilities/78729.md) · [Hostinger Wix migration](https://www.hostinger.com/ca/tutorials/wix-to-wordpress)
