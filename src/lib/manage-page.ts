// A-20: pure helpers for the /manage/ page's browser script (no DOM, no Cloudflare imports, so the unit
// tests can run them). The limits mirror the administration API (C-16, deliverables/H-manage-api.md): the
// server still checks everything; these checks only refuse a file before anything is sent.

export const MANAGE_MB = 1024 * 1024;
/** The API's maximum file size (`limits.maxFileSize`, 500 MiB). */
export const MANAGE_MAX_FILE_BYTES = 500 * MANAGE_MB;
/** The API's recommended part size (`partSize`, 10 MiB). */
export const MANAGE_PART_BYTES = 10 * MANAGE_MB;
/** The API's maximum number of parts (`limits.maxParts`). */
export const MANAGE_MAX_PARTS = 100;
/** A failed part is sent again up to this many times (so at most four sends of one part). */
export const MANAGE_PART_RETRIES = 3;
// C0 and C1 controls, bidi overrides and isolates: characters the API refuses in a file name.
// eslint-disable-next-line no-control-regex
const CONTROL_OR_BIDI = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/;

/** `size` in megabytes for a listing, one decimal place ("0.1 MB" for anything tiny but not empty). */
export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / MANAGE_MB;
  return mb < 0.1 ? '0.1 MB' : `${mb.toFixed(1)} MB`;
}

export interface PartPlan {
  /** 1-based, as the API numbers parts. */
  partNumber: number;
  /** Byte range of the file, end exclusive (Blob.slice(start, end)). */
  start: number;
  end: number;
}

/** Splits a file into parts of `partSize` bytes, the last one smaller if needed. Empty files have no parts. */
export function planParts(size: number, partSize: number = MANAGE_PART_BYTES): PartPlan[] {
  if (!Number.isInteger(size) || size <= 0 || !Number.isInteger(partSize) || partSize <= 0) return [];
  const count = Math.ceil(size / partSize);
  const parts: PartPlan[] = [];
  for (let i = 0; i < count; i++) {
    const start = i * partSize;
    parts.push({ partNumber: i + 1, start, end: Math.min(size, start + partSize) });
  }
  return parts;
}

/** A file name the API accepts: 1 to 200 characters, no slash, no "..", no control or bidi characters, not hidden. */
export function isValidFileName(name: string): boolean {
  if (name.length < 1 || name.length > 200) return false;
  if (name !== name.trim()) return false;
  if (/[/\\]/.test(name) || name.includes('..')) return false;
  if (CONTROL_OR_BIDI.test(name)) return false;
  if (name.startsWith('.') || name.startsWith('_') || name.endsWith('~')) return false;
  return true;
}

/** Lower-case extension without the dot ("" when there is none). */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export function isAllowedExtension(name: string, allowed: readonly string[]): boolean {
  return allowed.includes(extensionOf(name));
}

/** A song folder: lower-case letters, digits and hyphens, 1 to 60 characters (the API's rule for sample folders). */
export function isSongFolder(folder: string): boolean {
  return /^[a-z0-9-]{1,60}$/.test(folder);
}

export type UploadProblem = 'name' | 'type' | 'empty' | 'tooLarge';

/**
 * Checked in the browser before anything is sent. `allowed` is the folder's extensions (from the listing's
 * `limits.extensions`). Returns the first problem, or null when the file may be sent.
 */
export function uploadProblem(file: { name: string; size: number }, allowed: readonly string[], maxBytes = MANAGE_MAX_FILE_BYTES): UploadProblem | null {
  if (!isValidFileName(file.name)) return 'name';
  if (!isAllowedExtension(file.name, allowed)) return 'type';
  if (!(file.size > 0)) return 'empty';
  if (file.size > maxBytes) return 'tooLarge';
  return null;
}

/** True for a send that may work if it is simply tried again: no answer at all, a timeout, a rate limit or a server error. */
export function isRetryableStatus(status: number | null): boolean {
  return status === null || status === 408 || status === 429 || status >= 500;
}

/** The message the API sent (`message`), else the fallback. */
export function messageFrom(body: unknown, fallback: string): string {
  const m = (body as { message?: unknown } | null | undefined)?.message;
  return typeof m === 'string' && m.trim() !== '' ? m : fallback;
}

/** Only a 401 sends the person back to the sign-in step (the cookie is cleared by the server). */
export function needsSignIn(status: number): boolean {
  return status === 401;
}

/** Stripe and download links shown as links: http or https only. */
export function isSafeHttpUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

/** Shape of a date in Australia/Melbourne time, e.g. "27 Nov 2026, 10:15 am". '' when the input is not a date. */
export function formatMelbourne(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-AU', {
    timeZone: 'Australia/Melbourne', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
  }).format(d);
}

/** Cents to money in Australian dollars (or the order's currency): "$285.00". '' when the amount is not a number. */
export function formatMoney(cents: unknown, currency: unknown): string {
  if (typeof cents !== 'number' || !Number.isFinite(cents)) return '';
  const code = typeof currency === 'string' && /^[a-z]{3}$/i.test(currency) ? currency.toUpperCase() : 'AUD';
  return new Intl.NumberFormat('en-AU', { style: 'currency', currency: code }).format(cents / 100);
}

/** The step names the fulfilment records (src/lib/fulfilment-steps.ts, perusal.ts) mapped to the copy keys in manage.json. */
const STEP_KEYS: Record<string, string> = {
  'licence-pdf': 'licencePdf',
  'download-links': 'downloadLinks',
  'buyer-email': 'buyerEmail',
  'owner-email': 'ownerEmail',
  'perusal-credit': 'perusalCredit',
};
export function stepKey(step: string): string {
  return STEP_KEYS[step] ?? 'other';
}

/** Audit actions (H-manage-api.md) mapped to the copy keys in manage.json `changes`. */
const CHANGE_KEYS: Record<string, string> = {
  'sign-in-code-sent': 'signInCodeSent',
  'sign-in-code-failed': 'signInCodeFailed',
  'sign-in-refused': 'signInRefused',
  'sign-in': 'signIn',
  'sign-in-failed': 'signInFailed',
  'sign-out': 'signOut',
  'session-refused': 'sessionRefused',
  'upload-start': 'uploadStart',
  upload: 'upload',
  replace: 'replace',
  'upload-abort': 'uploadAbort',
  delete: 'delete',
  download: 'download',
  'order-resend': 'orderResend',
  // C-21 (labels added in A-28): the feedback loop's four audit actions.
  'report-decision': 'reportDecision',
  'report-reply': 'reportReply',
  'status-email': 'statusEmail',
  'github-webhook': 'githubWebhook',
  'report-assistant': 'reportAssistant',
  'passkey-added': 'passkeyAdded',
  'passkey-removed': 'passkeyRemoved',
  'passkey-sign-in-failed': 'passkeySignInFailed',
};

/**
 * Labels for the four C-21 audit actions. NEW WORDING NEEDING CLIENT APPROVAL (DECISIONS.md [A-28], golden/allowlist.json):
 * a code default, used when the page's `changes` copy (content/pages/manage.json) has no entry for the key, so the
 * editor's schema does not change.
 */
export const FEEDBACK_CHANGE_TEXT: Record<string, string> = {
  reportDecision: 'Said whether a change looks good',
  reportReply: 'Wrote about a report',
  statusEmail: 'Sent a report update by email',
  githubWebhook: 'Report progress updated',
  reportAssistant: 'Sent a report from the assistant',
  // Passkeys (owner-approved new wording, 2026-12-08).
  passkeyAdded: 'Added a passkey',
  passkeyRemoved: 'Removed a passkey',
  passkeySignInFailed: 'A passkey sign-in was refused',
};
export function changeKey(action: string): string {
  return CHANGE_KEYS[action] ?? 'other';
}

export interface AuditEntry { at?: string; email?: string; action?: string }
/** One line of "Recent changes": what, who and when. */
export function auditLine(entry: AuditEntry, whats: Record<string, string>): { what: string; who: string; when: string } {
  const key = changeKey(String(entry.action ?? ''));
  const what = whats[key] ?? FEEDBACK_CHANGE_TEXT[key] ?? whats.other ?? '';
  return { what, who: String(entry.email ?? ''), when: formatMelbourne(entry.at) };
}

/** Query string for `GET /api/manage/orders` (only the filters that are set; '' when none). */
export function ordersQuery(o: { status?: string; q?: string; cursor?: string | null; limit?: number }): string {
  const p = new URLSearchParams();
  if (o.status) p.set('status', o.status);
  const q = (o.q ?? '').trim();
  if (q) p.set('q', q);
  if (o.cursor) p.set('cursor', o.cursor);
  if (o.limit) p.set('limit', String(o.limit));
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** A trimmed address with one @ and a dot after it. The API makes the real check; this only stops an empty send. */
export function looksLikeEmail(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
}

/** Six digits, spaces ignored (the API ignores spaces too). */
export function isSixDigitCode(v: string): boolean {
  return /^\d{6}$/.test(v.replace(/\s+/g, ''));
}

/**
 * A folder slug written as words for a heading: "the-prize" becomes "The Prize". Used only when the perusal
 * data gives no title for the folder (the listing carries no titles for song folders).
 */
export function titleFromSlug(slug: string): string {
  return slug
    .split('-')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

/** Order statuses the filter offers (the API's names). */
export const ORDER_STATUSES = ['pending', 'paid', 'fulfilled', 'refunded', 'failed'] as const;

/** The first 160 characters of a report's message for the list (code points, so no character is split), with "…" when cut. */
export function reportPreview(message: unknown, max = 160): string {
  const chars = Array.from(String(message ?? '').trim());
  if (chars.length <= max) return chars.join('');
  return `${chars.slice(0, max).join('')}…`;
}

/** Query string for `GET /api/manage/reports` (the cursor only when there is one). */
export function reportsQuery(cursor: string | null | undefined): string {
  return cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
}

/** The Help tile's address from the page content: shown only when it is a safe http or https link, else null (tile hidden). */
export function helpLink(url: unknown): string | null {
  return typeof url === 'string' && url.trim() !== '' && isSafeHttpUrl(url.trim()) ? url.trim() : null;
}

/** The report types the list names in words (the API's values). */
export const REPORT_TYPES = ['design', 'wording', 'order', 'broken'] as const;

/**
 * A-29: the groups on the Home view and in the menu. NEW WORDING NEEDING CLIENT APPROVAL (DECISIONS.md [A-29],
 * golden/allowlist.json): the four headings are code defaults (no schema change). Tile and menu wording is unchanged.
 * `tiles` are the Home tile keys, `tabs` the menu views, in the order shown.
 */
export const MANAGE_GROUPS = [
  { key: 'website', heading: 'Your website', tiles: ['edit', 'files'], tabs: ['files'] },
  { key: 'orders', heading: 'Orders and payments', tiles: ['orders', 'payments'], tabs: ['orders'] },
  { key: 'support', heading: 'Support', tiles: ['assistant', 'report', 'reports', 'changes', 'help'], tabs: ['assistant', 'reports', 'changes'] },
  { key: 'email', heading: 'Email', tiles: ['mailing'], tabs: [] as string[] },
] as const;

/** The groups that have at least one of the given tiles, each with only the tiles present (a group with none is dropped). */
export function groupTiles<T extends { key: string }>(tiles: readonly T[]): Array<{ key: string; heading: string; tiles: T[] }> {
  return MANAGE_GROUPS.map((g) => ({
    key: g.key,
    heading: g.heading,
    tiles: (g.tiles as readonly string[]).map((k) => tiles.find((t) => t.key === k)).filter((t): t is T => !!t),
  })).filter((g) => g.tiles.length > 0);
}
