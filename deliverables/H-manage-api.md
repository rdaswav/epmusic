# Deliverable H (part): the client administration API (`/api/manage/*`, tasks C-16 and C-21)

For the `/manage/` pages (task A-20). Every route is handled by `src/lib/manage-handler.ts`; the code is the source of truth and the tests in `tests/unit/manage-*.test.ts` pin these shapes. All message texts below are **new wording that needs the client's approval** (DECISIONS.md `[C-16]`); show the `message` the API returns rather than copying the strings into the page, so a wording change happens in one place (`MANAGE_TEXT` in `src/lib/admin-auth.ts`, `FILES_TEXT` in `src/lib/manage-files.ts`, `ORDERS_TEXT` in `src/lib/manage-orders.ts`).

## Rules for every request

- Same origin only. Use `fetch` with `credentials: 'same-origin'` (the default). The session is an HttpOnly cookie (`__Host-epm_manage`), so the page never sees or stores a token.
- `POST` bodies are JSON (`Content-Type: application/json`) except upload parts, which are raw bytes (`Content-Type: application/octet-stream`). A form post (`application/x-www-form-urlencoded`, `multipart/form-data`, `text/plain`) is refused with 415, a missing or foreign `Origin` with 403. Never use a plain HTML `<form method="post">`.
- `GET`s never change anything.
- Every answer is JSON (except a file download) with `Cache-Control: no-store` and `X-Robots-Tag: noindex`.
- Success: `{ "ok": true, ... }`. Failure: `{ "ok": false, "error": "<code>", "message": "<text to show>" }`. Key the page's behaviour on `error`, show `message`.

### Errors any route can return

| Status | `error` | `message` | Page should |
|---|---|---|---|
| 503 | `not_configured` | Sign-in is not available right now. | show the message; nothing else works (secrets `ADMIN_EMAILS` or `ADMIN_SESSION_SECRET` missing) |
| 401 | `unauthenticated` | Please sign in again. | go back to the sign-in step (the cookie is cleared) |
| 403 | `forbidden` | This request was refused. | should never happen from the page itself (wrong Origin) |
| 415 | `unsupported_type` | This request was refused. | should never happen (wrong Content-Type) |
| 405 | `method` | Method not allowed. | bug in the page |
| 404 | `not_found` | Not found. | unknown path (bug), or see the route |
| 400 | `bad_request` | (varies) | body not JSON or a field of the wrong type |
| 413 | `too_large` | (varies) | body too large |
| 500 | `server` | Something went wrong. Please try again. | offer to retry |

## Sign-in

### `POST /api/manage/login`

Request: `{ "email": "elisa@example.com", "cf-turnstile-response": "<Turnstile token>" }` (render the Turnstile widget with the public site key, like the contact form).

| Status | Body |
|---|---|
| 200 | `{ "ok": true, "message": "If this address is allowed to sign in, a six-digit code is on its way. It works for 10 minutes." }` (the same for every address: then show the code step) |
| 400 | `error: "verification"`, "Verification failed. Please try again." (reset the widget) |
| 400 | `error: "invalid_email"`, "Please enter a valid email address." |
| 429 | `error: "rate_limited"`, "Too many attempts. Please wait a while and try again." (`Retry-After: 3600`) |
| 503 | `error: "verification_unavailable"`, "Verification is not available right now. Please try again." |
| 503 | `not_configured` (also when the Turnstile secret or Resend key is missing) |

### `POST /api/manage/verify`

Request: `{ "email": "elisa@example.com", "code": "123456" }` (spaces in the code are ignored).

| Status | Body |
|---|---|
| 200 | `{ "ok": true, "message": "You are signed in.", "email": "elisa@example.com", "expiresAt": "<ISO>" }` and the session cookie (12 hours) |
| 401 | `error: "invalid_code"`, "That code is not right or has expired. Please check it, or ask for a new code." (wrong, expired, used, replaced, or 5 wrong tries: offer "send a new code") |
| 400 | `error: "invalid_email"` |
| 429 | `error: "rate_limited"` (too many checks from this connection, or 20 wrong codes today for this address) |

Optional field: `"trust": true` keeps this device signed in for 30 days (cookie `Max-Age` 2592000) instead of 12 hours. Anything other than the boolean `true` is ignored.

### Passkeys (a fingerprint, face or device PIN instead of a code)

Built on WebAuthn with `@simplewebauthn/server` (`src/lib/admin-passkeys.ts`). Every route is a same-origin JSON POST like the rest. A passkey belongs to the site name it was made on (the request's host) and only works there; user verification is required; the address behind it must still be in `ADMIN_EMAILS` (re-read at each sign-in). A passkey sign-in gives the same cookie as the code, for 30 days. A passkey can only be added while signed in (so the emailed code stays the way in on a new device). Up to 10 per address.

| Route | Needs | Request | Answer |
|---|---|---|---|
| `POST passkey/login/options` | no session | `{}` | `200 { ok, options }` for `navigator.credentials.get` (no passkey named: the device picks). 60 an hour per IP (429) |
| `POST passkey/login/verify` | no session | `{ response }` (the browser's answer as JSON) | `200` as for `verify`, with the 30-day cookie; else `401 error: "passkey_failed"` (same answer for every reason). 30 an hour per IP |
| `POST passkey/register/options` | session | `{}` | `200 { ok, options }` for `navigator.credentials.create`; `409 passkey_limit` at 10 |
| `POST passkey/register/verify` | session | `{ response, name? }` | `200 { ok, message, passkey: { id, name, createdAt, lastUsedAt } }`; `400 passkey_failed` |
| `GET passkeys` | session | | `200 { ok, passkeys: [{ id, name, createdAt, lastUsedAt }] }` for the signed-in address |
| `POST passkeys/remove` | session | `{ id }` | `200 { ok, message }`; `404` if it is not this address's |

Challenges are random, single use, 5 minutes (table `admin_passkey_challenges`); the signature counter must not go backwards. Audit actions: `passkey-added`, `passkey-removed`, `passkey-sign-in-failed`; a passkey sign-in is a `sign-in` entry whose detail names the passkey.

### `POST /api/manage/logout`

Request: `{}`. Always `200 { "ok": true, "message": "You are signed out." }` and the cookie is cleared.

### `GET /api/manage/session`

`200 { "ok": true, "email": "elisa@example.com" }` when signed in, else 401. Use it on page load to choose between the sign-in step and the Files/Orders view.

### `GET /api/manage/audit`

`200 { "ok": true, "entries": [{ "id": 12, "at": "<ISO>", "email": "...", "action": "upload", "detail": "deliverables:products/<sku>/<file> (12582912 bytes)" }] }`, newest first, at most 100. Actions: `sign-in-code-sent`, `sign-in-code-failed`, `sign-in-refused`, `sign-in`, `sign-in-failed`, `sign-out`, `session-refused`, `passkey-added`, `passkey-removed`, `passkey-sign-in-failed`, `upload-start`, `upload`, `replace`, `upload-abort`, `delete`, `download`, `order-resend`, and (C-21) `report-decision`, `report-reply`, `status-email` (a status email sent to the reporter; its `email` is the reporter's address) and `github-webhook` (a label change the GitHub webhook made). The page's "Recent changes" labels for the four C-21 actions are code defaults in `src/lib/manage-page.ts` (A-28).

## Files

### `GET /api/manage/files`

```jsonc
{
  "ok": true,
  "limits": {
    "minPartSize": 5242880, "maxPartSize": 52428800, "recommendedPartSize": 10485760,
    "maxFileSize": 524288000, "maxParts": 100, "maxNameLength": 200,
    "extensions": { "deliverables": ["pdf","docx","doc","zip","mp3","m4a","mp4","mov","png","jpg","jpeg","webp","txt"],
                    "perusal": ["pdf"], "samples": ["mp3","m4a","wav"] }
  },
  "deliverables": {
    "products": [{
      "sku": "the-prize-complete-musical-package", "name": "The Prize - Musical Package", "kind": "package",
      "takesFiles": true,                  // false for the licence and perusal products: no upload button
      "deliveredFrom": "bucket",           // "bucket" | "content-list" (files list in the editor wins) | "perusal-mapping" | "none"
      "contentFiles": [],                  // the editor's list when deliveredFrom is "content-list"
      "files": [{ "key": "products/<sku>/<name>", "name": "<name>", "size": 123, "uploaded": "<ISO>" }]  // in buyer order
    }],
    "perusal": [{
      "sku": "perusal-scripts-1", "name": "Perusal Scripts",
      "files": [{ "key": "...", "name": "The Talent Show - Perusal Script.pdf", "size": 1, "uploaded": "<ISO>",
                  "musical": { "slug": "the-talent-show", "title": "The Talent Show" } }],  // musical null: unmapped
      "unmapped": ["<names in the folder no musical is mapped to>"],
      "missing": [{ "musical": "<slug>", "title": "<title>", "file": "<mapped name not in the folder>" }]
    }],
    "trash": [{ "key": "trash/<ISO>/<original key>", "originalKey": "...", "deletedAt": "<ISO>", "size": 1 }]
  },
  "samples": {
    "publicBase": "https://pub-16b9d50d6d1043efb84af75044c791e2.r2.dev/",
    "folders": [{ "folder": "the-prize", "files": [{ "key": "the-prize/<name>", "name": "<name>", "size": 1, "uploaded": "<ISO>", "url": "<public URL>" }] }],
    // folder "" holds files at the bucket root
    "trash": [ /* as above */ ]
  }
}
```

The perusal mapping is read-only here (it is edited in the editor, Products and prices > Perusal Scripts). 503 `unavailable` "File storage is not available right now." when a bucket is not bound.

### Uploading a file (multipart)

Keys: deliverables `products/<sku>/<file name>` (package or choreography sku; the perusal sku takes PDFs only); samples `<folder>/<file name>` with folder in lower-case letters, digits and hyphens. File names: 1 to 200 characters, no `/` or `\`, no `..`, not starting with `.` or `_`, not ending `~`, no control characters, an allowed extension.

1. `POST /api/manage/files/upload/start` `{ "bucket": "deliverables" | "samples", "key": "...", "contentType": "<file.type>", "size": <bytes>, "replace": false }`
   (`contentType`, `size` and `replace` are optional; send `file.type` and `file.size`.)
   200: `{ "ok": true, "uploadId": "...", "bucket", "key", "contentType", "replacing": false, "partSize": 10485760, ...limits }`.
2. Split the file into `partSize` chunks (10 MiB). For each, in order, one at a time:
   `POST /api/manage/files/upload/part?uploadId=<encodeURIComponent(uploadId)>&partNumber=<1..100>`, body = the chunk (`Blob.slice`), `Content-Type: application/octet-stream`.
   200: `{ "ok": true, "partNumber": 1, "etag": "...", "size": 10485760 }`. Keep `{ partNumber, etag }`. A failed part can be sent again with the same number.
3. `POST /api/manage/files/upload/complete` `{ "uploadId": "...", "parts": [{ "partNumber": 1, "etag": "..." }, ...] }` (every part, in order).
   200: `{ "ok": true, "message": "Uploaded." | "Replaced. The old version is in the trash.", "replaced": false, "trashKey": null, "file": { "bucket", "key", "name", "size", "uploaded", "url"? } }`.
4. On cancel or any failure: `POST /api/manage/files/upload/abort` `{ "uploadId": "..." }` -> 200 `{ "ok": true, "message": "Upload cancelled." }`.

A file under 10 MiB is one part. All parts but the last must be the same size and at least 5 MiB; the last may be smaller.

| Status | `error` | `message` | When |
|---|---|---|---|
| 409 | `exists` | A file with this name already exists. Choose Replace to overwrite it. | start without `replace: true` (body also has `existing: { size, uploaded }`); or complete, if someone created it meanwhile. Ask, then start again with `replace: true` |
| 400 | `bad_key` | That file name or place is not allowed. / File names must be 1 to 200 characters, with no slashes, no "..", and must not start with a dot or underscore. | |
| 400 | `no_files` | This product does not take uploaded files. | licence, unknown sku |
| 400 | `bad_bucket` | Unknown bucket. | |
| 415 | `bad_type` | This type of file cannot be uploaded here. / This file does not look like an MP3, M4A or WAV recording. | extension not allowed; a sample whose first bytes are not audio |
| 415 | `type_mismatch` | The file type does not match its name. | `contentType` contradicts the extension |
| 413 | `too_large` | The file is too large (the limit is 500 MB). / Each part must be 5 MB to 50 MB, all the same size except the last. | |
| 411 | `length_required` | The part has no length. | |
| 400 | `part_size` | Each part must be 5 MB to 50 MB, all the same size except the last. | complete with a bad layout |
| 400 | `parts_mismatch` | The parts do not match what was uploaded. Please start again. | |
| 404 | `upload_unknown` | This upload is not known or has finished. Please start again. | |
| 409 | `upload_expired` | This upload is too old. Please start again. | older than a day |
| 500 | `trash_failed` | The file could not be moved to the trash. Nothing was deleted. | replace could not keep the old version |

### `POST /api/manage/files/delete`

`{ "bucket": "deliverables" | "samples", "key": "<key from the listing>" }` -> 200 `{ "ok": true, "message": "Moved to the trash.", "trashKey": "trash/<ISO>/<key>" }`. Errors: 404 `missing` "That file is not there any more."; 409 `changed` "The file changed while it was being moved. Please try again."; 500 `trash_failed`; 400 `bad_key`. Confirm with Elisa before calling it. A deleted product file stops being delivered at once.

### `GET /api/manage/files/download?bucket=deliverables&key=<encodeURIComponent(key)>`

Streams the file as an attachment (deliverables only; samples have public URLs). Use a plain link (`<a href download>`): the cookie goes with it. 400 `bad_bucket` / `bad_key`, 404 `missing`.

## Orders

### `GET /api/manage/orders?status=&q=&cursor=&limit=`

`status`: `pending`, `paid`, `fulfilled`, `refunded`, `failed` (optional). `q` (optional, up to 100 characters): part of the buyer email or school name (any case), or an exact licence number (any of the order's licences, C-20) or order id. `limit` 1 to 100 (default 100). `cursor`: the previous answer's `nextCursor`.

```jsonc
{ "ok": true, "nextCursor": null,   // a string when there are more
  "orders": [{
    "id": "...", "created": "<ISO>", "status": "fulfilled", "customerEmail": "...", "school": "...",
    "productNames": ["The Prize - Musical Package", "Additional Performing Rights Licence"],
    "amount": 28500, "currency": "aud",   // cents
    "licenceNumber": "EP-2026-0001",      // or null
    "licenceNumbers": ["EP-2026-0001", "EP-2026-0002"],  // C-20: every licence of the order (one per package), the first one first; [] when none
    "perusalMusical": { "slug": "the-talent-show", "title": "The Talent Show" },  // or null
    "steps": [{ "step": "buyer-email", "completedAt": "<ISO>" }],               // recorded fulfilment steps
    "stripeDashboardUrl": "https://dashboard.stripe.com/test/payments/pi_...",   // or null
    "canResend": true                     // paid or fulfilled
  }] }
```

Errors: 400 `bad_request` with "Unknown order status." / "The search is too long." / "That page of results is not valid any more. Please start again.".

### `GET /api/manage/orders/<id>`

`{ "ok": true, "order": { ...the summary above, "updated", "performances", "performanceDetails", "contactName", "howHeard", "howHeardOther", "performanceDates", "performanceVenue", "answers": [{ "label", "value" }] (C-17, read-only lines for the page), "existingLicenceNumber", "items": [{ "sku", "name", "kind", "quantity", "unitAmount", "performances"? , "musical"?, "extraFor"? }] (C-20: the optional fields on cart orders), "lines": [{ "sku", "name", "kind", "performances", "perusalMusical": { "slug", "title" } | null, "licenceNumber" }] (C-20: one per product bought, extra performances folded into their package; show these), "licences": [{ "licenceNumber", "musical", "school", "performances", "issuedAt", "expiresAt", "amends" }] } }`. 404 `not_found` "Order not found.".

### `POST /api/manage/orders/<id>/resend`

`{}` or `{ "to": "corrected@school.example" }` (the corrected address is used for this email only; it is not saved on the order).

| Status | Body |
|---|---|
| 200 | `{ "ok": true, "message": "New download links were emailed.", "orderId", "links": [{ "label", "url" }], "expiresAt": "<ISO>", "sent": true, "to": "<address>" }`; for an order of several products (C-20) also `"items": [{ "sku", "name", "musical", "licenceNumber", "links" }]` (`links` above is all of them together) |
| 409 | `error: "not_paid"`, "Links can only be sent for a paid order. This order is refunded, failed or not paid yet." (`status` is included) |
| 409 | `error: "no_product"`, "This order's product is no longer in the catalogue." |
| 400 | `error: "invalid_email"`, "Please enter a valid email address." |
| 404 | `not_found`, "Order not found." |
| 502 | `error: "send_failed"`, "The email could not be sent. The links are below so you can send them yourself." plus `links`, `expiresAt`, `to`: show the links |
| 500 | `error: "not_configured"`, "Download links are not configured." |

There is no refund action: link to `stripeDashboardUrl`.

## Home and Sent reports (A-21)

(A-29: the Home tiles are shown in four labelled groups, Your website, Orders and payments, Support and Email; no API change.)

### `GET /api/manage/links`

`200 { "ok": true, "stripeDashboardUrl": "https://dashboard.stripe.com/test/" }`. The Stripe dashboard root in the key's mode, the same rule as `stripeDashboardUrl` on orders (test for a test key or no key, live for `sk_live_`/`rk_live_`). Only the address: never the key. The Home tile for payments uses it and keeps its safe default if this call fails.

### `GET /api/manage/reports?cursor=`

Read-only. Sent reports from `POST /api/report` (the `reports` table), newest first by `created_at` then `id`, 25 a page. Since C-21 each report also carries the feedback loop's fields, read from GitHub by the Worker with `GITHUB_ISSUES_TOKEN` (never by the browser).

```jsonc
{ "ok": true, "nextCursor": null,   // a string when there are more; pass it back as ?cursor=
  "github": "ok",                   // "ok"; "off" (no token: status from D1 only); "unavailable" (GitHub failed: same)
  "waiting": 2,                     // report issues waiting for her (a question, or a change to look at), all of them; null unless github is "ok"
  "reports": [{
    "id": "rpt_...",                // for the decision and reply routes below
    "created": "<ISO>",             // shown in Australia/Melbourne time by the page
    "type": "design",               // design, wording, order or broken
    "page": "/musicals/the-prize/",
    "message": "...",               // trimmed, at most 400 characters (the page shows the first 160)
    "hasScreenshot": true,          // a yes or no only: no key, no R2 path, no link
    "issueUrl": null,               // C-21: always null (Elisa is never sent to GitHub); kept so the A-21 page does not break
    "reference": "#12",             // the report's reference (the issue number), or null when it was sent by email only
    "status": "ready",              // see the table below
    "statusText": "Ready for you to look at.",
    "waiting": true,                // status is needs-info or ready
    "previewUrl": "https://fix-issue-12-epmusic.<sub>.workers.dev/",  // "Look at the change", or null
    "forElisa": "The cast photo now shows faces.",                     // the pull request's "For Elisa:" text, or null
    "thread": [                     // client-visible comments and her own replies only, oldest first, plain text
      { "from": "team", "at": "<ISO>", "text": "Which phone was it on?" },
      { "from": "you", "at": "<ISO>", "text": "My iPhone." },
      { "from": "you", "at": "<ISO>", "text": "", "decision": "approve" }   // decision: "approve" or "changes"
    ],
    "canDecide": true,              // show Looks good / Needs more work (status ready, approved or changes-requested)
    "canReply": true                // show the reply box (filed, and GitHub answered)
  }] }
```

| `status` | `statusText` | From |
|---|---|---|
| `not-filed` | Received. The owner has it by email. | no issue (GitHub was not configured or failed when it was sent) |
| `received` | Received. We will look at it soon. | label `status:received`, no status label, or GitHub not reachable |
| `working` | We are working on it. | `status:working` |
| `needs-info` | We have a question for you. | `status:needs-info` |
| `ready` | Ready for you to look at. | `status:preview` |
| `approved` | You said it looks good. It will go live soon. | `status:approved` |
| `changes-requested` | You asked for more work. We are on it. | `status:changes-requested` |
| `live` | Done. It is live on the website. | `status:live` |
| `closed` | Closed. | the issue is closed without `status:live` |

Precedence when several labels are set: live, closed, approved, changes-requested, ready, needs-info, working, received.

The server never returns `screenshot_key`, any `reports/` path, the viewport, the name, a GitHub address (issue or pull request; also removed from comment text and the "For Elisa:" text) or an internal comment. A comment is in `thread` only if it starts with `<!-- client -->` (shown as `team`) or `<!-- from-client -->` (shown as `you`) **and** its author is an owner, member or collaborator of the repository. `previewUrl` is only ever an `https://` address on `*.workers.dev` or the site's own host: the newest one in a client-visible comment, else one in the open pull request's body. Session and allowlist checks and the errors are the same as the other routes (401 `unauthenticated` when signed out or the address was removed from `ADMIN_EMAILS`; 405 for POST).

GitHub calls per request: one for the latest 100 report issues, one for recent pull requests, one per report on the page that has comments (and one per issue older than the latest 100): at most about 28, under Cloudflare's 50 subrequests on the free plan.

| Status | `error` | `message` | When |
|---|---|---|---|
| 400 | `bad_request` | That page of results is not valid any more. Please start again. | a cursor that was not made by this API |

Wording: new, needs the client's approval (DECISIONS.md `[A-21]` and `[C-21]`). Implemented in `src/lib/manage-reports.ts` and `src/lib/manage-feedback.ts`; tests in `tests/unit/manage-reports.test.ts` and `tests/unit/manage-feedback.test.ts`.

## Feedback loop (C-21)

The rest of `deliverables/I-feedback-loop.md` section 3 piece 4. All behind the same gate as every route (session, `ADMIN_EMAILS`, same origin, JSON). Writes are also limited to 30 an hour per signed-in address (`429 rate_limited`, "Too many attempts. Please wait a while and try again.") and each one is audited. GitHub is reached only by the Worker, with `GITHUB_ISSUES_TOKEN`; the browser never talks to GitHub and no answer points there.

### `POST /api/manage/reports/<id>/decision`

Request: `{ "decision": "approve" | "changes", "note": "..." }`. `note` is optional for `approve`, required for `changes`, at most 2000 characters, no control characters.

`200 { "ok": true, "message": "Thank you. You said it looks good.", "status": "approved", "statusText": "You said it looks good. It will go live soon.", "decision": "Looks good" }` (for `changes`: "Thank you. Your note has been sent.", `changes-requested`, "Needs more work").

What it does, in order: checks that the report has an issue, that the issue is a `from-elisa` issue naming this report on its first line, and that a change is on offer (status `ready`, `approved` or `changes-requested`); on the issue removes the other decision label and adds `status:approved` or `status:changes-requested`; posts her comment

```
<!-- from-client -->
<!-- epmusic-decision approve -->
**Looks good**

````text
her note, exactly as typed (in a fence, so nothing in it can mention anyone, link, or pose as a marker)
````
```

then labels every open pull request that closes the issue the same way (so `.github/workflows/merge-approved.yml` sees it; a failure there is recorded in the audit for the owner and does not fail the request), and audits `report-decision` (for example `rpt_... #12 looks good with a note (26 characters); pull requests #9`; never the note itself).

| Status | `error` | `message` | When |
|---|---|---|---|
| 400 | `decision_invalid` | Please choose Looks good or Needs more work. | `decision` missing or another value |
| 400 | `text_required` | Please say what needs more work. | `changes` without a note |
| 400 | `text_too_long` | Your note is too long. Please keep it under 2000 characters. | |
| 400 | `text_invalid` | Your text has characters that cannot be sent. Please remove them and try again. | control characters |
| 404 | `not_found` | That report was not found. | |
| 409 | `not_filed` | This report was sent by email only, so it cannot be answered here. | no issue, or the issue is not this report's |
| 409 | `not_ready` | There is no change to look at yet for this report. | status is not ready, approved or changes-requested |
| 503 | `feedback_unavailable` | This is not available right now. Please try again later. | `GITHUB_ISSUES_TOKEN` not set |
| 502 | `github_unavailable` | This could not be sent just now. Please try again in a few minutes. | GitHub failed (a retry is safe) |
| 429 | `rate_limited` | Too many attempts. Please wait a while and try again. | 30 writes an hour |

### `POST /api/manage/reports/<id>/reply`

Request: `{ "message": "..." }`, 1 to 4000 characters, no control characters. Posts `<!-- from-client -->` then her message in a fence. When the issue had `status:needs-info`, that label goes and `status:working` comes (the question is answered, so it no longer waits for her). Audits `report-reply` (for example `rpt_... #12 (38 characters); question answered`).

`200 { "ok": true, "message": "Thank you. Your message has been sent.", "status": "working", "statusText": "We are working on it." }`. Errors as for the decision (`text_required` "Please write a message.", `text_too_long` "Your message is too long. Please keep it under 4000 characters.", `text_invalid`, `not_found`, `not_filed`, `feedback_unavailable`, `github_unavailable`, `rate_limited`). A reply is accepted whatever the status, also on a closed report.

### `GET /api/manage/changes`

"What's changed": merged pull requests that have a "For Elisa:" section, newest merge first, at most 50 (from the latest 100 closed pull requests), with the reports each one answered.

```jsonc
{ "ok": true, "github": "ok",       // "off" without the token, then "changes" is []
  "changes": [{ "mergedAt": "<ISO>", "summary": "The cast photo now shows faces.", "reports": [{ "id": "rpt_...", "reference": "#12" }] }] }
```

`502 github_unavailable` "The list of changes is not available right now. Please try again later." when GitHub fails. Pull requests without a "For Elisa:" section are internal and never listed. Changes Elisa makes herself in the editor go straight to `main` without a pull request and are **not** in this list yet (reading commits would need the token's Contents permission; DECISIONS.md `[C-21]`).

### Report assistant (C-22)

A short chat that helps the signed-in client write a well-qualified report. Same session, allowlist and CSRF checks as every route above; all three are `POST` with a JSON body. The model is Cloudflare Workers AI (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`) called over REST with the Worker secrets `WORKERS_AI_TOKEN` and `WORKERS_AI_ACCOUNT_ID`; it has no tools, sees no site data and never touches GitHub. Nothing it says is trusted: the draft is validated like a form post when she sends it.

| Route | Body | Answer |
|---|---|---|
| `assistant/chat` | `{ "messages": [{ "role": "user" \| "assistant", "content": "..." }] }`, at most 24 messages, each at most 2000 characters, 14,000 in all, ending on a `user` message (no `system` role) | `{ "ok": true, "reply": "..." }` |
| `assistant/draft` | the same | `{ "ok": true, "draft": { "type": "design" \| "wording" \| "order" \| "broken" \| "", "page": "/path" \| "", "message": "..." } }`. A garbled model answer gives empty fields, not an error |
| `assistant/submit` | `{ "type", "page", "message", "viewport"? }`, validated exactly as `POST /api/report` (no screenshot, no name; the reporter is always her session address) | `{ "ok": true, "filed", "emailed", "id", "reference": "#<issue>", "message" }`. Same filing path as `/api/report` (`fileReport`): D1 row, GitHub issue with `from-elisa`, the type and `status:received`, the owner's email and her "received" email. Audit action `report-assistant` |

Errors: `400` (`no_messages`, `bad_request`, `too_long`, `invalid_report` with the form's own message), `413`, `429` `rate_limited` (60 model calls an hour and 200 a day, 5 reports an hour, per address), `503 unavailable` without the two secrets (`submit` still works), `502 assistant_failed` when Workers AI errors or answers nothing, `502 not_sent` when neither the issue nor the email worked. Messages: `ASSISTANT_TEXT` in `src/lib/manage-assistant.ts`.

### Status emails and `POST /api/github-webhook`

Not a manage route; listed here for the page's sake. GitHub calls `POST /api/github-webhook` (signature `X-Hub-Signature-256` with the Worker secret `GITHUB_WEBHOOK_SECRET`, compared in constant time; unsigned or wrong: 401; secret unset: 503; body over 1 MiB: 413; another repository or an event it does not handle: 202). Each delivery acts at most once per issue (the delivery id starts the audit detail, `delivery <id> #<n> ...`). It emails the reporter as from Claude, the AI assistant (sender name "Claude, the EPmusic website assistant (AI)" at the usual sending address, reply-to `OWNER_EMAIL`):

| When | Email |
|---|---|
| a report is sent while signed in (sent by `/api/report` itself) | "Your report #12 has arrived" |
| label `status:needs-info`, or a new client-visible comment while it is set (not twice within 15 minutes) | "A question about your report #12" |
| label `status:preview` | "Ready to look at: your report #12", with the newest client-visible preview address |
| a merged pull request that closes the issue, label `status:live`, or the issue closed as completed (once per issue) | "It is live: your report #12", with the "For Elisa:" text; the merge also adds `status:live` |

New commits on a pull request that carries `status:approved` or `status:changes-requested` remove both from the pull request and the issue and put `status:preview` back, so she is asked to look again; `merge-approved.yml` turns auto-merge off on new commits. Emails go only to the reporter recorded on the issue's first line, and only while that address is in `ADMIN_EMAILS`; reports sent while signed out have no reporter and get no emails. Every link in them is to the site (`/manage/#reports`) or a preview address. Implemented in `src/lib/github-webhook.ts` and `src/lib/feedback-email.ts`; tests in `tests/unit/github-webhook.test.ts`, `tests/unit/feedback.test.ts` and `tests/integration/manage.test.ts`.
