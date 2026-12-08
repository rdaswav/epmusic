# Deliverable G: Deploy runbook (preview, Stripe webhook, real-service tests)

**For:** the person who handles the back end. **Task:** S-04p (prepared before any account exists), then S-04 (preview deploy) and C-11 (real-service tests).
**Linked from:** [`F-build-plan.md`](F-build-plan.md) §6. **Rules:** [`CLAUDE.md`](../CLAUDE.md). Stripe stays in **test mode** until H3-01. Nothing here uses a live key, and every script refuses one.

The scripts were built and tested against fakes of the Cloudflare and Stripe APIs (`tests/unit/setup-scripts.test.ts`). They have never talked to the real services. Read "What a real run may trip over" before the first run.

## 1. Who does what

| Step | Claude | Only a human |
|---|---|---|
| Create the Cloudflare account, add yourself as member | | yes (H1-01) |
| Create the API token (section 3) and hand it over through the session's secret prompt | | yes |
| Turn on Zero Trust (free plan) and One-time PIN login, once | | yes |
| Register the account's `workers.dev` subdomain (or let Claude do it with `WORKERS_SUBDOMAIN`) | optional | yes if not delegated |
| Create D1, R2, KV; patch `wrangler.jsonc`; apply migrations | `pnpm setup:cloudflare` | |
| Turnstile widget, Access application and policy | `pnpm setup:cloudflare` (needs the extra token permissions) | else by hand, section 9 |
| Set Worker secrets and settings | `pnpm setup:cloudflare` (values from env) | the human supplies the values |
| Create the TinaCloud project, hand over `PUBLIC_TINA_CLIENT_ID` and `TINA_TOKEN` | | yes (H1-03) |
| Create the Stripe account, hand over the **test** secret key | | yes (H1-02) |
| Create the Stripe webhook endpoint and store its secret | `pnpm setup:stripe` | |
| Resend account and key, Kit form ID | | yes (H1-04) |
| Upload the real product files to R2 under `products/<sku>/` (perusal scripts: `products/perusal-scripts-1/<Musical title> - Perusal Script.pdf`, then list each in the product's Perusal scripts) | | yes (H1-05) |
| Build and deploy the preview | `pnpm deploy:preview` | |
| Run the real-service tests | C-11 | the by-hand checks listed in `tests/integration/README.md` (pay with a test card, read the inbox) |
| Client looks at the preview (S-05) | | yes |
| DNS at the registrar, live keys, production domain (L-01, H3) | | yes |

## 2. Order of operations

```
1. human: Cloudflare account + API token            (H1-01, section 3)
2. human: TinaCloud project                          (H1-03)  optional for the first preview
3. human: Stripe account, test mode, test secret key (H1-02)
4. human: Resend key (H1-04); optional now, needed for emails
5. pnpm setup:cloudflare --dry-run                   read the plan
6. pnpm setup:cloudflare                             resources, wrangler.jsonc patch, migrations, secrets
7. git add wrangler.jsonc && commit                  the ids are not secrets; commit them
8. pnpm deploy:preview --dry-run, then pnpm deploy:preview   prints the preview URL
9. pnpm setup:stripe --dry-run, then pnpm setup:stripe       webhook endpoint for that URL
10. C-11: real-service tests                         section 8
```

Exact commands, with the keys in the environment (the session's secret prompt sets them; never paste keys into chat or a file in the repo):

```bash
export CLOUDFLARE_API_TOKEN=...            # section 3
export CLOUDFLARE_ACCOUNT_ID=...           # 32 hex characters, dashboard > Workers & Pages sidebar
export STRIPE_TEST_SECRET_KEY=sk_test_...  # test mode only
export RESEND_API_KEY=re_...               # when H1-04 is done
export OWNER_EMAIL=owner@example.com       # where "new order" mail goes
export ACCESS_ALLOWED_EMAILS=owner@example.com,you@example.com   # enables the Access step

pnpm setup:cloudflare --dry-run
pnpm setup:cloudflare
pnpm deploy:preview
pnpm setup:stripe
```

`--only <step>` runs one step (plus the token check): `pnpm setup:cloudflare --only secrets`. Steps, in order: `verify`, `d1`, `r2`, `kv`, `subdomain`, `patch`, `migrate`, `turnstile`, `access`, `secrets`.

Every script is safe to run again: it looks for what exists first, creates only what is missing, and says what it did. `--dry-run` prints the plan and makes no network call, no wrangler call and no file write.

## 3. The Cloudflare API token

Dashboard: **Manage Account > Account API tokens > Create Token > Create Custom Token** (a user token under My Profile > API Tokens works too). Name it "EPmusic build". Under **Account resources** pick the client's account only.

| Permission (group > item) | Level | Needed for |
|---|---|---|
| Account > Workers Scripts | Edit | deploy, `secret put`, the workers.dev subdomain |
| Account > D1 | Edit | create the database, apply migrations |
| Account > Workers R2 Storage | Edit | create the bucket, read its public-access settings |
| Account > Workers KV Storage | Edit | the `SESSION` namespace |
| Account > Account Settings | Read | the token and account check |
| Account > Turnstile | Edit | optional: the form widget |
| Account > Access: Apps and Policies | Edit | optional: the admin Access application |
| Account > Access: Organizations, Identity Providers, and Groups | Read | optional: reads the team domain |
| User > User Details | Read | `wrangler whoami`, which `detect.mjs` uses for H1-01 (unverified: add it if whoami fails) |
| Zone > DNS | Edit (zone `epmusic.com.au`) | L-01 only: DNS cutover and the SPF/DKIM records |
| Zone > Workers Routes | Edit (same zone) | L-01 only: the production hostname |

For the first preview you can leave out Turnstile, Access, the two Zone rows and User Details; those steps then report "skipped" and nothing else is affected. Set an expiry date if the client wants one. Hand the token over through the session's secret prompt. If it is ever pasted somewhere it should not be, roll it in the dashboard (token > Roll).

## 4. Environment variables each script reads

None of these may be committed. The scripts also read a git-ignored `.env.preview` that they write themselves (only non-secret values: `SITE_URL`, `PUBLIC_TURNSTILE_SITE_KEY`, `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`); a variable in the real environment always wins over the file.

| Variable | `setup:cloudflare` | `setup:stripe` | `deploy:preview` | Notes |
|---|---|---|---|---|
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | required | required to store the secret | required | |
| `STRIPE_TEST_SECRET_KEY` (or `STRIPE_SECRET_KEY`) | written to the Worker as `STRIPE_SECRET_KEY` | required | | must start `sk_test_` |
| `STRIPE_TEST_WEBHOOK_SECRET` (or `STRIPE_WEBHOOK_SECRET`) | written as `STRIPE_WEBHOOK_SECRET` | "secret already known" | | normally unset: `setup:stripe` stores it itself |
| `STRIPE_WEBHOOK_API_VERSION` | | optional | | default: the version `stripe` in `package.json` is pinned to; `default` = the account's |
| `RESEND_API_KEY` | written | | | |
| `GITHUB_ISSUES_TOKEN` | not written by the script: set by hand with `wrangler secret put GITHUB_ISSUES_TOKEN` (never in the repo) | | | optional. Fine-grained GitHub token on `rdaswav/epmusic` only: Issues read and write and (C-21, L-02) Pull requests read. Without it `/api/report` still stores and emails the report and the page says it was not filed, and the feedback loop in `/manage/` shows the status from D1 only |
| `GITHUB_WEBHOOK_SECRET` | not written by the script: set by hand, e.g. `openssl rand -hex 32 \| npx wrangler secret put GITHUB_WEBHOOK_SECRET`, and the same value in the GitHub webhook (L-02) | | | C-21, optional. Verifies `X-Hub-Signature-256` on `POST /api/github-webhook`. Unset: the webhook answers 503 and no status emails are sent after the first one (reports and the admin area still work) |
| `WORKERS_AI_TOKEN`, `WORKERS_AI_ACCOUNT_ID` | not written by the script: set by hand. Cloudflare dashboard > My Profile > API Tokens > create a token from the "Workers AI" template (that permission only), then `npx wrangler secret put WORKERS_AI_TOKEN`; the account id (32 hex characters, Workers & Pages overview) as a plain variable or `npx wrangler secret put WORKERS_AI_ACCOUNT_ID` | | | C-22, optional. The `/manage/` report assistant (`POST /api/manage/assistant/*`) calls Workers AI through its REST API (not a wrangler `ai` binding, which always runs remotely and breaks local runs, tests and CI). Unset: the assistant answers 503 "not available" and the report form still works. Free daily allowance, then billed to the Cloudflare account |
| `TURNSTILE_SECRET_KEY`, `PUBLIC_TURNSTILE_SITE_KEY` | if both are set no widget is created; else the widget's values are used | | the site key is a build variable | |
| `TURNSTILE_EXTRA_DOMAINS` | optional | | | comma-separated, besides the preview host |
| `DOWNLOAD_SIGNING_KEY` | written if set; else generated once, never replaced | | | at least 32 bytes |
| `SITE_URL` | written (default: from the workers.dev subdomain) | the webhook URL base | learned from the deploy | https; `deploy:preview` accepts only `*.workers.dev` |
| `WORKERS_SUBDOMAIN` | registers the account's subdomain if it has none | | | e.g. `epmusic` gives `epmusic.epmusic.workers.dev`. A naming choice: ask first |
| `ACCESS_ALLOWED_EMAILS` | enables the Access step | | | comma-separated |
| `ACCESS_APP_HOSTNAMES` | optional | | | default: the preview hostname |
| `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` | written; the Access step fills them in if unset | | | `.env.example` placeholders are rejected |
| `OWNER_EMAIL`, `EMAIL_FROM`, `DOWNLOAD_LINK_DAYS` | written when set | | | |
| `ADMIN_EMAILS` | not written by the script: set by hand with `wrangler secret put ADMIN_EMAILS` (H1-09) | | | C-16. Comma-separated, case-insensitive: the addresses that may sign in to `/api/manage/` (the owner and Elisa). Unset: every `/api/manage/` route answers 503 |
| `ADMIN_SESSION_SECRET` | not written by the script: set by hand, e.g. `openssl rand -base64 48 \| npx wrangler secret put ADMIN_SESSION_SECRET` | | | C-16. At least 32 bytes. Signs the `/api/manage/` session cookie and keys the stored HMAC of each sign-in code. Unset or short: every `/api/manage/` route answers 503 |
| `PRODUCT_LISTING_CACHE_SECONDS` | not written | | | C-16, optional. Seconds (0 to 30, default 30) an isolate may reuse a product folder listing. Normally leave unset |
| `PUBLIC_TINA_CLIENT_ID`, `TINA_TOKEN` | | | TinaCloud build when both set, else Tina local mode | `/admin` needs them |
| `PREVIEW_NOINDEX` | | | `deploy:preview` always sets 1 for its builds | |
| `STRIPE_LIVE_ALLOWED` | never set | refuses if set | refuses if set | a live key anywhere in the environment is refused too |

**Runtime settings are stored as Worker secrets**, including the ones that are not sensitive (`SITE_URL`, `ACCESS_*`, `OWNER_EMAIL`, `EMAIL_FROM`, `DOWNLOAD_LINK_DAYS`). Reason: `wrangler deploy` deletes dashboard variables that are not in `wrangler.jsonc`, while secrets survive every deploy, and the Worker reads both the same way (`env.NAME`). Values go to wrangler on stdin, never in argument lists or logs.

## 5. What each script does

**`pnpm setup:cloudflare`** (`scripts/cf-setup.mjs`)

1. `verify`: token is active, account readable.
2. `d1`: get-or-create database `epmusic`. `r2`: get-or-create bucket `epmusic-deliverables`, then check that the `r2.dev` URL and custom domains are off; if either is on it warns and exits non-zero, and never changes it. The bucket stays private; files leave only through signed `/dl/` links. `kv`: get-or-create namespace `epmusic-session`.
3. `subdomain`: reads the account's `workers.dev` subdomain (registers one only if `WORKERS_SUBDOMAIN` is set). This gives the preview URL `https://epmusic.<subdomain>.workers.dev` before the first deploy.
4. `patch`: edits `wrangler.jsonc` as text, so every comment stays: the D1 `database_id` replaces `local-placeholder-replace-at-H1-01`, and a `kv_namespaces` entry pins the `SESSION` id. The Astro adapter adds an unpinned `SESSION` KV binding when the config has none, and wrangler then provisions a new namespace on a fresh deploy, which breaks the editor-triggered second deploy. **Commit the patched file**: ids are not secrets.
5. `migrate`: `wrangler d1 migrations apply DB --remote` (migrations 0001 to 0008; already-applied ones are skipped; 0006 adds `orders.perusal_musical` for C-14 and must be applied before the C-14 code is deployed; 0007 adds the C-16 tables `admin_audit`, `admin_login_codes`, `admin_sessions`, `admin_uploads` and `admin_upload_parts` and must be applied before the C-16 code is deployed; 0010 adds the passkey tables `admin_passkeys` and `admin_passkey_challenges` (additive; apply before passkeys are used); 0008 adds the C-17 answer columns `orders.contact_name`, `how_heard`, `how_heard_other`, `performance_dates` and `performance_venue` and must be applied before the C-17 code is deployed).
6. `turnstile` (optional): widget "EPmusic site forms" for the preview hostname. Site key to `.env.preview`; secret straight to the Worker.
7. `access` (optional): Access application "EPmusic admin" for `<host>/api/admin/` with an Allow policy for `ACCESS_ALLOWED_EMAILS`; captures the AUD tag and team domain.
8. `secrets`: `wrangler secret put` for each value that is provided. A value that is not provided is left alone (never deleted). `DOWNLOAD_SIGNING_KEY` is generated only when the Worker has none.

If the Worker does not exist yet, the first `secret put` makes an empty placeholder Worker and `pnpm deploy:preview` later replaces its code; secrets are kept.

**`pnpm deploy:preview`** (`scripts/deploy-preview.mjs`)

Refuses to run if `STRIPE_LIVE_ALLOWED` is set, any environment variable holds a live Stripe key, `SITE_URL` is not a `workers.dev` host, or `wrangler.jsonc` still has the placeholder id or no pinned `SESSION` id. Then: build (`scripts/build.mjs`, in TinaCloud mode when `PUBLIC_TINA_CLIENT_ID` and `TINA_TOKEN` are set, else local mode with a warning), `wrangler deploy`, read the `workers.dev` URL from the output, make sure the `SITE_URL` secret equals it, and, if the build did not know that URL, rebuild and redeploy once so canonical URLs and `success_url` are right. It prints the URL and the next steps.

How the adapter output is deployed (checked against the installed packages): `astro build` writes `dist/server/wrangler.json` (a copy of `wrangler.jsonc` plus the adapter's `ASSETS`, `IMAGES` and `SESSION` bindings and `main: entry.mjs`) and `.wrangler/deploy/config.json`, which redirects wrangler to it. A plain `wrangler deploy` follows the redirect. Never pass `-c wrangler.jsonc` to `deploy`. Check without uploading: `npx wrangler deploy --dry-run` (after a build).

**Preview noindex.** A build is a preview when `SITE_URL` is a `*.workers.dev` host or `PREVIEW_NOINDEX=1`. A preview build has `robots.txt` with `Disallow: /`, an `X-Robots-Tag: noindex, nofollow` header on every route (`_headers` for static files, a small middleware for `/api`, `/dl` and `/tina-island`), and no sitemap. A production build takes none of these paths and is unchanged (`robots.txt` still points at the sitemap). Before L-01 make sure `PREVIEW_NOINDEX` is not set in the production build environment, and that Workers Builds' production branch has the production `SITE_URL`.

If Cloudflare's Git integration (Workers Builds) builds the preview instead of `deploy:preview`, set these **build variables**: `SITE_URL` (the workers.dev URL), `PREVIEW_NOINDEX=1`, `PUBLIC_TINA_CLIENT_ID`, `TINA_TOKEN`, `PUBLIC_TURNSTILE_SITE_KEY`; build command `pnpm build`, deploy command `npx wrangler deploy`.

**`pnpm setup:stripe`** (`scripts/stripe-setup.mjs`)

Needs `STRIPE_TEST_SECRET_KEY` and `SITE_URL` (the preview URL; read from `.env.preview` after `deploy:preview`). Refuses any key not starting `sk_test_` before making any call. Creates (or reuses) the endpoint `${SITE_URL}/api/webhook` with exactly the events below. Stripe shows an endpoint's signing secret only when it creates it, so the script pipes it from the API response into `wrangler secret put STRIPE_WEBHOOK_SECRET` and never prints it. If the endpoint exists and the Worker has no secret, it stops with exit code 3 and asks for `--rotate`, which creates a replacement, stores its secret, and only then deletes the old endpoint.

Webhook events:

- `checkout.session.completed`
- `checkout.session.async_payment_succeeded`
- `checkout.session.async_payment_failed`
- `checkout.session.expired`
- `charge.refunded`
- `invoice.paid`
- `invoice.voided`
- `invoice.marked_uncollectible`

## 6. After the preview is up: the human checklist that remains

1. Open the URL. `curl -s https://<preview>/robots.txt` must show `Disallow: /`; `curl -sI https://<preview>/` must show `x-robots-tag: noindex, nofollow`.
2. `/admin` (needs the TinaCloud variables at build): sign in, edit, save.
3. Zero Trust for `/api/admin/*`: `workers.dev` hostnames may not be allowed as an Access application's hostname (believed, unverified). If the `access` step is skipped or fails, either protect the Worker's `workers.dev` route with Access from the Worker's settings (Domains & Routes > Enable Cloudflare Access) or wait for the production hostname at L-01. The Worker verifies the Access JWT itself, so `/api/admin/resend` answers 401/403 until Access is in place; nothing else depends on it. Then follow F-build-plan §6 steps 6 and 8.
4. Upload the real package files to R2 under `products/<sku>/<file name>` (H1-05), or let Elisa upload them through `/manage/` (C-16): a package or choreography product with `files: []` delivers whatever is directly in its folder, so check each folder holds only the files a buyer should get. Leave the bucket private. For perusal scripts, upload `products/perusal-scripts-1/<Musical title> - Perusal Script.pdf` and add a row in the Perusal Scripts product (musical + file name); only listed musicals can be bought, and each buyer receives only their chosen musical's PDF (C-14).
5. Kit form ID in Site settings (H1-04).

## 7. Rollback

```bash
npx wrangler deployments list --name epmusic        # recent deployments and their version ids
npx wrangler rollback --name epmusic                # previous version (asks to confirm)
npx wrangler rollback <version-id> --name epmusic   # a specific version
npx wrangler deployments status --name epmusic      # check what is live now
```

A rollback changes the Worker code and static files only. D1 migrations are forward-only and are not undone; the 0001 to 0008 migrations are additive, so older code keeps working with the newer schema. C-20 (carts) added no migration. Rolling back past C-20 is safe for single-product orders; a cart order paid after the rollback would be fulfilled only for its first product (older code reads only the first line), so do not roll back past C-20 while carts are on sale, or re-send those orders after rolling forward. Secret changes create their own versions, so check `deployments status` after a rollback and re-run `pnpm setup:cloudflare --only secrets` if a value is not what you expect. If the problem is content, revert the commit in Git and let TinaCloud or the next deploy rebuild.

## 8. C-11: the real-service tests

After steps 1 to 9 of section 2 and the by-hand items in section 6:

```bash
INTEGRATION_TARGET=real \
STRIPE_SECRET_KEY=$STRIPE_TEST_SECRET_KEY \
STRIPE_WEBHOOK_SECRET=whsec_...  RESEND_API_KEY=re_... \
pnpm test:integration
```

The full list of what is automatic and what is by hand is in `tests/integration/README.md`. The harness refuses to start in `real` mode unless the key starts with `sk_test_`. The suite uses a local D1 and R2 with fixture files; pointing it at the real bucket needs the H1-05 files.

## 9. Doing the optional steps by hand

If a token lacks Turnstile or Access permission, the step reports "skipped". By hand: create the Turnstile widget (Dashboard > Turnstile > Add widget, hostnames: the preview host and later `www.epmusic.com.au`), then set `PUBLIC_TURNSTILE_SITE_KEY` as a build variable and `TURNSTILE_SECRET_KEY` as a Worker secret. For Access follow F-build-plan §6 (C-04 checklist) and set `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`.

## 10. Rotating each secret

Rotation is: change the value at the provider, then `VAR=new pnpm setup:cloudflare --only secrets` (only the variables you provide are written).

| Secret | How | Effect |
|---|---|---|
| `DOWNLOAD_SIGNING_KEY` | `DOWNLOAD_SIGNING_KEY=$(openssl rand -base64 48) pnpm setup:cloudflare --only secrets` | **Every download link already emailed stops working.** Re-send with the admin resend endpoint. Only rotate if it leaked |
| `STRIPE_SECRET_KEY` | Stripe Dashboard (test mode) > Developers > API keys > roll; then `STRIPE_TEST_SECRET_KEY=... pnpm setup:cloudflare --only secrets` | none for buyers |
| `STRIPE_WEBHOOK_SECRET` | `pnpm setup:stripe --rotate` | the new endpoint's secret replaces the old one; the old endpoint is deleted |
| `RESEND_API_KEY` | Resend dashboard > API keys > create new, delete old; then `RESEND_API_KEY=... pnpm setup:cloudflare --only secrets` | emails fail between delete and update: set the new one first |
| `GITHUB_ISSUES_TOKEN` | GitHub > Settings > Developer settings > fine-grained tokens > regenerate (repository `rdaswav/epmusic` only, permissions Issues: read and write and Pull requests: read, nothing else); then `wrangler secret put GITHUB_ISSUES_TOKEN` | reports are not filed as issues between expiry and update (they are still emailed); the admin area cannot show status or take decisions and replies |
| `GITHUB_WEBHOOK_SECRET` | `openssl rand -hex 32`, then `npx wrangler secret put GITHUB_WEBHOOK_SECRET` and paste the same value in GitHub > repository Settings > Webhooks > the site's webhook > Secret | deliveries in between fail with 401 (no status emails); redeliver them from the webhook's Recent Deliveries tab afterwards, each is acted on once |
| `WORKERS_AI_TOKEN` | Cloudflare dashboard > My Profile > API Tokens > roll or recreate the Workers AI token; then `npx wrangler secret put WORKERS_AI_TOKEN` | the report assistant says it is not available until updated; the report form and filing are unaffected |
| `TURNSTILE_SECRET_KEY` | Turnstile dashboard > widget > rotate secret; then `TURNSTILE_SECRET_KEY=... pnpm setup:cloudflare --only secrets` | forms fail in between |
| `ACCESS_AUD`, `ACCESS_TEAM_DOMAIN` | change only if the Access application is recreated; re-run `--only access,secrets` | admin resend 403s until updated |
| `ADMIN_SESSION_SECRET` | `openssl rand -base64 48 \| npx wrangler secret put ADMIN_SESSION_SECRET` | everyone signed in to `/manage/` is signed out and any sign-in code already emailed stops working; they sign in again. Nothing rotates it automatically |
| `ADMIN_EMAILS` | `npx wrangler secret put ADMIN_EMAILS` with the new comma-separated list | takes effect on the next request: a removed address is refused at once, even mid-session, and its session is ended |
| `CLOUDFLARE_API_TOKEN` | dashboard > token > Roll; give the new value through the session prompt | the Worker does not hold it |
| `TINA_TOKEN` | TinaCloud dashboard; update the build variable | editor sign-in |

### The song-sample bucket binding (C-16)

`wrangler.jsonc` binds `SAMPLES` to the existing public bucket `epmusic-samples` (served at `https://pub-16b9d50d6d1043efb84af75044c791e2.r2.dev/`). The bucket must exist in the account before a deploy with this binding (it does; `pnpm setup:cloudflare` does not create it). The Worker writes to it only from the signed-in `/api/manage/files` routes.

### Abandoned uploads

`/api/manage/files/upload/abort` aborts an upload the page cancels, and the Worker aborts uploads left open for more than a day when the next upload starts. As a backstop add an R2 lifecycle rule to both buckets: R2 > bucket > Settings > Object lifecycle rules > "Abort incomplete multipart uploads" after 1 day (or `npx wrangler r2 bucket lifecycle add epmusic-deliverables` and the same for `epmusic-samples`, choosing the abort-multipart option). Do not add an expiry rule for `trash/` without asking the client: the trash is the only undo for a delete.

### The feedback loop's GitHub webhook (C-21, set up in L-02)

Owner only; a Claude session cannot store either secret.

1. **Token.** Edit the fine-grained token behind `GITHUB_ISSUES_TOKEN` (repository `rdaswav/epmusic` only): Issues read and write (already there), add **Pull requests: read**. Nothing else. If labelling a pull request is refused with this token (GitHub's rules for the issues-labels endpoint on a pull request), the decision still works on the issue, the audit says "the pull request labels could not be changed", and `merge-approved.yml` will not see it: then also add Pull requests: write, or label the pull request by hand.
2. **Labels.** Create on the repo (Issues > Labels), if not there: `status:received`, `status:working`, `status:needs-info`, `status:preview`, `status:approved`, `status:changes-requested`, `status:live`, `class:safe`, `class:decision`.
3. **Secret.** `openssl rand -hex 32 | tee /dev/tty | npx wrangler secret put GITHUB_WEBHOOK_SECRET` (copy the printed value once, for the next step; never into chat, an issue or the repo). Do it while no build is running.
4. **Webhook.** GitHub > repository Settings > Webhooks > Add webhook: Payload URL `https://<site>/api/github-webhook`, Content type **application/json** (a form-encoded delivery is refused before the handler), Secret = the value from step 3, SSL verification on, "Let me select individual events": **Issues**, **Pull requests**, **Issue comments**, nothing else. Save: GitHub sends a ping, which must show 200 under Recent Deliveries.
5. **Check.** Signed in to `/manage/`, send a report from `/report`: an issue with `status:received` and, if Resend's domain is verified, the "has arrived" email from Claude. Add `status:needs-info` to that issue by hand: the delivery shows 200 and the question email arrives once. Redeliver it: 200, no second email.

No migration: the loop stores nothing new in D1 (the reporter is on the issue's first line; the delivery ids are in `admin_audit`). Without `GITHUB_WEBHOOK_SECRET` the webhook answers 503 and nothing else changes; reports still reach the owner by email.

## 11. What a real run may trip over

These are unverifiable until the first real run; each has a fallback.

- **Token permissions.** A missing permission shows as an HTTP 403 with the failing path. Core steps stop; Turnstile, Access and subdomain steps are skipped with a message.
- **Account vs user tokens.** The check tries the account-token verify endpoint, then the user one.
- **workers.dev subdomain.** A brand-new account has none. Register it in the dashboard (Workers & Pages) or set `WORKERS_SUBDOMAIN`. Without it, `deploy:preview` may stop at wrangler's own prompt.
- **Access request shape.** The Access API calls (reusable policy, `destinations`) follow the current API reference but are not exercised against the real service.
- **Turnstile secret.** The script reads the secret from the widget's API response. If the API does not return it for an existing widget, set `TURNSTILE_SECRET_KEY` by hand.
- **Stripe API version.** The endpoint is pinned to the SDK's version (`stripe` in `package.json`). If Stripe rejects it, set `STRIPE_WEBHOOK_API_VERSION=default`.
- **A secret set before the first deploy** makes a placeholder Worker. If the later deploy shows the secrets missing, re-run `pnpm setup:cloudflare --only secrets`.
- **Wrangler prompts.** Wrangler may ask to confirm in some states (for example overwriting a deployment made from the dashboard). Run the printed command by hand and answer.

## 12. Images Elisa uploads

An image uploaded in the TinaCMS media manager is committed to GitHub as `public/uploads/<name>`, and the next Cloudflare build treats it like the migrated ones: `pnpm build` scans `public/uploads/` (png, jpg, jpeg, webp, gif), reads each file's real size, writes its WebP variants (cached by sha256, so a rebuild with no new images adds about 0.1 s) and merges the sizes with `manifest.json` into the git-ignored `src/generated/image-sizes.json`, so pages get `width`, `height`, a WebP `srcset` and lazy loading with no manual step. `manifest.json` is never edited and its entries win. A corrupt file or an unsupported type (avif, heic, tiff) does not fail the build: the Cloudflare build log shows `[images] warning: <file>: <reason>; skipped` and the page shows the original image. An SVG is served as it is. Until the build that follows an upload has run (and in `astro dev`), the page shows the original file.
