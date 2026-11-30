# Commerce integration suite (C-10) and how C-11 reuses it

The suite drives the **built** Worker (`dist/server`) over HTTP: `/api/checkout`, `/api/webhook`, `/api/invoice-request`,
`/api/contact`, `/api/report`, `/api/admin/resend`, `/api/manage/*` (C-16) and `/dl/<token>`.

```
pnpm test:integration                         # builds the site, then runs everything on emulation (~1 minute)
INTEGRATION_REUSE_BUILD=1 pnpm test:integration   # reuse the existing dist/ (CI does this; it builds first)
```

## What runs where (emulation, the default)

| Piece | Emulation |
| --- | --- |
| Worker | `wrangler dev` on a copy of `dist/server`, local persistence in a temp dir, repo migrations applied |
| D1, R2 | local (Miniflare), buckets `DELIVERABLES` and `SAMPLES`. Fixture files are uploaded to `products/<sku>/...` |
| Stripe | `tests/integration/support/mock-server.ts`, reached through `STRIPE_API_BASE` (only with an `sk_test_` key) |
| Resend | same server, `RESEND_API_BASE` (only with an `re_test_` key). Records every email, can inject failures |
| Turnstile | same server, `TURNSTILE_VERIFY_URL` (only with Cloudflare's dummy secrets) |
| GitHub issues | same server (`/github/repos/<owner>/<repo>/issues`), `GITHUB_API_BASE` (only with a `gh_test_` token). Records issues, can inject failures. C-21: also answers the reads of the manage API (the recorded issues with their labels; no comments, no pull requests). The GitHub webhook is called by the test itself, signed with the stack's test `GITHUB_WEBHOOK_SECRET` |
| Webhooks | built from the mock's stored sessions, signed with `stripe.webhooks.generateTestHeaderString` |

No network beyond localhost is needed. The harness patches a **copy** of the built catalogue chunk (see `support/stack.ts`);
nothing in `src/`, `content/` or `dist/` changes. The first package and the first choreography product, the licence and the
perusal product get two explicit files (`Script.pdf`, `Tracks/01 Overture.mp3`): the old explicit-list behaviour. Every other
package and choreography product keeps `files: []` as in content and delivers from the bucket listing (C-16); its folder
holds `Script.pdf` and `01 Overture.mp3` (the nested `Tracks/` file is ignored by the listing). `stack().listingSkus` lists
them. The Worker gets test-only `ADMIN_EMAILS` (`elisa@epmusic.test` and the owner address), `ADMIN_SESSION_SECRET` and
`PRODUCT_LISTING_CACHE_SECONDS=0`; sign-in codes are read from the mock Resend inbox.

Files: `purchase` (every SKU, 4 performances), `webhook` (signature, replay, concurrency, retry), `links` (expiry, tamper,
refund), `licences` (perusal redemption, extra licences), `perusal` (C-14: a perusal script for the chosen musical, its link, resend), `checkout-answers` (C-17: the buy page questions to the Stripe session, order, licence PDF and emails), `forms` (invoice request, contact, site report, admin resend, live-key refusal), `manage` (C-16: code sign-in, a 12 MiB upload in three parts delivered to the next buyer, explicit lists unchanged, delete to the trash, order resend, samples, every route refused without a session).

## C-11: the same scenarios against real Stripe test mode and Resend

Run once the `H1-*` keys exist. **Stripe test mode only**: the harness refuses to start `real` mode unless the key starts
with `sk_test_`.

```
INTEGRATION_TARGET=real \
STRIPE_SECRET_KEY=sk_test_...        # test-mode secret key (H1-02)
INTEGRATION_MAIN_PORT=8788           # optional: fixed port for `stripe listen --forward-to`
STRIPE_WEBHOOK_SECRET=whsec_...      # from `stripe listen --print-secret` or the test-mode endpoint
RESEND_API_KEY=re_...                # real Resend key for the verified sending domain (H1-05)
TURNSTILE_SECRET_KEY=...             # test or real secret (only needed by hand-run form checks)
pnpm test:integration
```

In `real` mode every override (`STRIPE_API_BASE`, `RESEND_API_BASE`, `TURNSTILE_VERIFY_URL`) is left unset for the main Worker
and only `real.test.ts` runs. It still uses a local D1/R2 and the patched fixture catalogue; point `R2` at the real bucket and
real package files by replacing the harness's `mkInstance` seeding with a remote binding when H1-01 exists.

Which scenarios need what:

| Scenario | Real-service run |
| --- | --- |
| Checkout for every SKU, catalogue prices | automatic (`real.test.ts`): creates real test-mode sessions and reads them back with the Stripe API |
| Live-key refusal | automatic (needs no keys; still runs on the mock) |
| Payment, `checkout.session.completed`, fulfilment, emails, links | needs the **Stripe CLI** forwarding to the Worker: `stripe listen --forward-to http://127.0.0.1:<main port>/api/webhook` (set `INTEGRATION_MAIN_PORT=8788` so the port is known in advance), pay the session URL in a browser with `4242 4242 4242 4242`, then re-run with `INTEGRATION_PAID_SESSION=cs_test_...`. Check the received emails in the Resend dashboard and the invoice in the Stripe dashboard by hand |
| Perusal promo code, redemption | needs a real payment as above (Stripe creates the coupon and promotion code for real; check them in the dashboard). Redeem by entering the emailed code at a package checkout |
| Webhook replay, concurrency, retry-after-failure | `stripe events resend evt_...` replays a real event; the mock's failure injection has no real equivalent (revoke the Resend key temporarily to see the 500, then restore it and let Stripe retry) |
| Refund, link 410 | `stripe refunds create --payment-intent pi_...` (or the dashboard), which sends the real `charge.refunded` |
| Invoice request | automatic POST needs a real Turnstile token, so submit the form on the page by hand; pay the invoice from its hosted page (or "Mark as paid" for a bank-transfer case) to send `invoice.paid`; void it to send `invoice.voided` |
| Contact form | by hand with the real Turnstile widget; check the owner's inbox |
| Site report | by hand on the page with the real Turnstile widget. With `GITHUB_ISSUES_TOKEN` set, check the new issue on `rdaswav/epmusic` (labels `from-elisa` and the type) and the owner's inbox; without it, the page says the report was not filed. Open the screenshot link and check the bucket is still private |
| Link expiry, tampering | automatic on emulation; identical code path in real mode, no extra service involved |
| Admin resend | needs a real Cloudflare Access login on the deployed Worker (H1-01); the handler path is covered on emulation |
| Client administration (`/api/manage/`) | by hand on the deployed preview once `ADMIN_EMAILS` and `ADMIN_SESSION_SECRET` are set (H1-09): sign in with the code Resend delivers (only to the Resend account owner until the sending domain is verified), upload a file, buy, delete. Real R2 multipart limits and the r2.dev public URL of a sample are not proven on emulation |

Never put live keys in this suite. Real sessions and invoices created in test mode are harmless but are not cleaned up.

## What emulation cannot prove

- Stripe's real behaviour: Checkout rendering, tax, promotion-code validation at checkout (minimum amount, one-use), invoice
  PDFs and hosted pages, event ordering and retry timing, the exact shape of events (the suite builds them by hand).
- Resend delivery (SPF/DKIM, spam placement, attachment size limits, real idempotency semantics).
- Real Cloudflare Access JWTs, Turnstile tokens, R2 at scale and the real production bindings.
- The real package files (fixtures stand in for them).
