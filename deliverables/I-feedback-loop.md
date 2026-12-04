# Deliverable I: The feedback loop (Elisa's reports to live changes)

**Goal:** Elisa reports, sees progress, looks at the change and approves it without leaving the EPmusic site or using any third-party site. The owner reviews and approves only what carries risk, and that share shrinks over time. **Decided by the owner (2026-11-30):** Elisa approves inside `/manage/`; her email is recorded on each report; triage runs daily (scheduled task, changed 2026-11-30) and on demand; the safe class below may merge itself once Elisa approves and the checks pass.

## 1. The lifecycle

| Step | What happens | Issue label | Elisa is told |
|---|---|---|---|
| Report | She sends it from `/report` (her email is recorded). GitHub issue created, owner emailed. | `from-elisa`, type label, `status:received` | Email: "We've got it" with the reference number |
| Triage | `/triage` (on demand) reproduces it, classifies it, comments. A question for her goes in a client-visible comment. | `status:working`, `class:safe` or `class:decision`, `status:needs-info` when asking | Email only when it asks her something |
| Fix | Branch `fix/issue-<n>`, pull request with a plain-language "For Elisa:" section, `Closes #<n>`, CI runs. | `status:preview` once the preview address exists | Email: "Ready to look at", with the preview link |
| Approval | Elisa opens the report in `/manage/`, looks at the preview, presses **Looks good** or **Needs more work** (with a note). | `status:approved` or `status:changes-requested` | Confirmation on screen |
| Merge | `class:safe` + approved + CI green: merges itself (GitHub auto-merge). `class:decision`: the owner approves and merges. | | |
| Live | The merge deploys; the issue closes. | `status:live` | Email: "It's live", with what changed |

A change Elisa makes herself in the editor goes straight to `main` as today; she sees it in the "What's changed" list.

## 2. Classes and who approves

| Class | Examples | Approval before it goes live |
|---|---|---|
| `class:safe` | Crops, alignment, spacing, captions, photos, fonts within the tokens, content tweaks, links | Elisa on the preview, then automatic once the required checks pass |
| `class:decision` | Design beyond the tokens or mockup, new wording the agent had to write, new pages or features, anything touching prices, licence terms, payments, emails buyers receive, checkout, security, or a new vendor or running cost | Elisa says what she wants first; the owner approves the pull request |
| Never automatic | Live Stripe keys, secrets, DNS, database migrations, deleting data | The owner does it |

The agent chooses the class and says why in the issue; when unsure it chooses `class:decision`. The owner can change the label at any time. As confidence grows, the safe list is widened by editing this table.

## 3. Pieces to build

1. **Reporter email** (task C-21): `/report` asks for her email (remembered in the browser), stored on the report (`reporter_email`). Used only for the status emails.
2. **GitHub webhook** (task C-21): `POST /api/github-webhook`, signature verified (`X-Hub-Signature-256` with the Worker secret `GITHUB_WEBHOOK_SECRET`), one delivery handled once (delivery id table), events: issues (labeled, closed), pull_request (opened, synchronize, closed and merged), issue_comment. It updates the report's cached status in D1 and sends the status emails above through Resend.
3. **Client-visible comments** (task C-21): a comment is shown to Elisa only if it starts with the marker `<!-- client -->` AND its author is an owner, member or collaborator of the repository. Elisa's replies are posted by the site as comments starting `<!-- from-client -->`. She never sees an internal comment.
4. **Manage API** (task C-21): `GET /api/manage/reports` returns status, preview link, the client-visible thread and the "For Elisa" summary; `POST /api/manage/reports/<id>/decision` {approve | changes, note}; `POST /api/manage/reports/<id>/reply` {message}; `GET /api/manage/changes` the list of merged changes in plain words (from merged pull requests' "For Elisa:" sections). All behind the existing session and allowlist; GitHub is only reached with the existing issues token (needs Pull requests: read added).
5. **Pages** (task A-28): in `/manage/`, Sent reports shows each report's status in plain words, the preview link ("Look at the change"), the buttons and the reply box; the Home hero shows how many reports are waiting for her; a "What's changed" view.
6. **Previews** (task L-02, owner and orchestrator): `.github/workflows/preview.yml` builds each pull request as a noindex preview and uploads it as a Worker version with the alias `pr-<number>` (`npx wrangler versions upload --preview-alias`), then comments the address on the pull request, so nothing live is touched (it needs the repository secret `CLOUDFLARE_API_TOKEN`, Workers Scripts: Edit; Cloudflare's own non-production branch builds were tried first and kept running a stale build command, see DECISIONS.md [L-02]); GitHub branch protection on `main` (pull request required, the CI check `build-and-test` required); `.github/workflows/merge-approved.yml` turns on auto-merge for pull requests labelled `class:safe` + `status:approved`. Before live Stripe keys exist, add a separate staging environment so previews never run on live data.
8. **Report assistant** (task C-22): a chat in `/manage/` (Support group, tile and menu "Report assistant") that asks the follow-up questions triage would otherwise ask (page, exact item, exact change, device, order reference), so the report that reaches GitHub is already well qualified. She presses **Make my report**, edits the draft (type, page, message) and presses **Send report**; filing is the same path as `/report`, so labels, emails and triage are unchanged. It never files by itself, cannot see or change the site, and the report form stays as the fallback (and the way to attach a picture). Cloudflare Workers AI over REST; see `H-manage-api.md` "Report assistant (C-22)" and `DECISIONS.md [C-22]`.
7. **Triage** (`/triage`, updated): follows this lifecycle: labels, the "For Elisa:" section, client-visible comments, and the preview address in the pull request.

**As built (C-21, DECISIONS.md `[C-21]`).** Pieces 1 to 4 differ from the text above in three ways, all to store nothing new (no migration): the reporter's address is her **signed-in** `/manage/` address (no field on the form, so nobody can aim status emails at a stranger), recorded on the issue's first line as an HTML comment (`<!-- epmusic-report {"id":…,"reporter":…} -->`) rather than in a `reporter_email` column; the status is read from GitHub's labels when the admin area asks, not cached in D1; and "one delivery handled once" uses the existing `admin_audit` table (each side effect's detail starts `delivery <id> #<n>`), not a delivery table. The "we've got it" email is sent by `/api/report` itself. API shapes: `deliverables/H-manage-api.md`, "Feedback loop (C-21)".

## 4. Guardrails

- Everything the agent writes for Elisa is plain language, no jargon, no internal paths, no secrets.
- Required checks before any merge: build, unit, integration, e2e, `check:copy`, `check:coverage`, `check:links`, type check (the CI workflow `build-and-test`).
- Copy is never invented by the agent: new wording is flagged `class:decision`.
- Every status email and approval is recorded in the existing audit table.
- If anything in this loop is unconfigured (token, webhook secret, email domain), reports still reach the owner by email and nothing is lost.
