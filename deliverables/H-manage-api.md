# Deliverable H (part): the client administration API (`/api/manage/*`, task C-16)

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

### `POST /api/manage/logout`

Request: `{}`. Always `200 { "ok": true, "message": "You are signed out." }` and the cookie is cleared.

### `GET /api/manage/session`

`200 { "ok": true, "email": "elisa@example.com" }` when signed in, else 401. Use it on page load to choose between the sign-in step and the Files/Orders view.

### `GET /api/manage/audit`

`200 { "ok": true, "entries": [{ "id": 12, "at": "<ISO>", "email": "...", "action": "upload", "detail": "deliverables:products/<sku>/<file> (12582912 bytes)" }] }`, newest first, at most 100. Actions: `sign-in-code-sent`, `sign-in-code-failed`, `sign-in-refused`, `sign-in`, `sign-in-failed`, `sign-out`, `session-refused`, `upload-start`, `upload`, `replace`, `upload-abort`, `delete`, `download`, `order-resend`.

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

### `GET /api/manage/links`

`200 { "ok": true, "stripeDashboardUrl": "https://dashboard.stripe.com/test/" }`. The Stripe dashboard root in the key's mode, the same rule as `stripeDashboardUrl` on orders (test for a test key or no key, live for `sk_live_`/`rk_live_`). Only the address: never the key. The Home tile for payments uses it and keeps its safe default if this call fails.

### `GET /api/manage/reports?cursor=`

Read-only. Sent reports from `POST /api/report` (the `reports` table), newest first by `created_at` then `id`, 25 a page.

```jsonc
{ "ok": true, "nextCursor": null,   // a string when there are more; pass it back as ?cursor=
  "reports": [{
    "created": "<ISO>",             // shown in Australia/Melbourne time by the page
    "type": "design",               // design, wording, order or broken
    "page": "/musicals/the-prize/",
    "message": "...",               // trimmed, at most 400 characters (the page shows the first 160)
    "hasScreenshot": true,          // a yes or no only: no key, no R2 path, no link
    "issueUrl": "https://github.com/rdaswav/epmusic/issues/12"   // or null: then the report was received by email
  }] }
```

The server never returns `screenshot_key`, any `reports/` path, the viewport or the name. `issueUrl` is passed on only when it is an `https://github.com/` address. Session and allowlist checks and the errors are the same as the other routes (401 `unauthenticated` when signed out or the address was removed from `ADMIN_EMAILS`; 405 for POST).

| Status | `error` | `message` | When |
|---|---|---|---|
| 400 | `bad_request` | That page of results is not valid any more. Please start again. | a cursor that was not made by this API |

Wording: new, needs the client's approval (DECISIONS.md `[A-21]`). Implemented in `src/lib/manage-reports.ts`; tests in `tests/unit/manage-reports.test.ts`.
