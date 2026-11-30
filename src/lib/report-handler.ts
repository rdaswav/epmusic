// HTTP layer for POST /api/report (C-13): the client's channel for reporting design changes and problems.
// Order of operations, like /api/contact:
//   1. method (405) and config: Turnstile secret, and at least one of GitHub / Resend       -> 500
//   2. read the multipart body (413 when it is clearly too large, 400 when unreadable)
//   3. Turnstile                                                                             -> 400 failed, 503 unreachable
//   4. validate fields and the screenshot (declared type AND real bytes)                     -> 400 / 413
//   5. rate limit per IP (D1 counter only)                                                   -> 429
//   6. store the screenshot privately in R2 and sign a 90-day link                           -> 500 if that fails
//   7. insert the report row in D1 (best effort: a D1 failure does not stop the next steps)
//   8. create a GitHub issue (skipped without GITHUB_ISSUES_TOKEN; a failure is not fatal)
//   9. email the owner through Resend (a failure is not fatal when the issue exists)
//  10. neither the issue nor the email worked                                                -> 502, so the visitor retries
//  11. C-21: when the reporter is signed in to /manage/ (the session cookie), their address is the report's
//      reporter: it goes in the issue's first line (an HTML comment, see feedback.ts) and on the owner's email,
//      and they get the "your report has arrived" status email. Anonymous reports have no reporter and no emails.
// Responses are always JSON: { ok: true, filed, emailed, id, reference, tracked, message } or { ok: false, error }
// (C-21: reference is "#<issue>" or the id; tracked says whether a signed-in reporter was recorded).
// The token, the R2 key and the owner's address never appear in an issue, an email or a response.
import { getCatalogue, type Catalogue } from './catalogue';
import type { D1Database } from './db';
import { audit, sessionEmail } from './admin-auth';
import { emailSettingsOf, renderBlocks, sendEmail, type Block, type EmailEnv } from './email';
import { ISSUE_LABEL, reportMeta, STATUS_LABELS } from './feedback';
import { sendStatusEmail } from './feedback-email';
import { GITHUB_REPO, issueNumberOf } from './github';
import { siteOrigin } from './links';
import { REPORT_ID_PREFIX, REPORT_LINK_DAYS, reportKey, signReportLink } from './links';
import type { R2WritableBucket } from './r2';
import { isLimited, recordHits, sha256Hex } from './rate-limit';
import { githubApiBase, turnstileUrl } from './test-overrides';
import { TURNSTILE_VERIFY_URL, verifyTurnstile } from './turnstile';

export interface ReportEnv extends EmailEnv {
  DB: D1Database;
  DELIVERABLES?: R2WritableBucket;
  TURNSTILE_SECRET_KEY?: string;
  OWNER_EMAIL?: string;
  SITE_URL?: string;
  DOWNLOAD_SIGNING_KEY?: string;
  /** Fine-grained token, Issues write on this repository only. Unset: reports are stored and emailed, not filed. */
  GITHUB_ISSUES_TOKEN?: string;
  /** C-21: a signed-in /manage/ session (these two, as for /api/manage/) records the reporter's address. */
  ADMIN_EMAILS?: string;
  ADMIN_SESSION_SECRET?: string;
  /** Test-only overrides, guarded in test-overrides.ts. */
  TURNSTILE_VERIFY_URL?: string;
  GITHUB_API_BASE?: string;
}

export interface ReportDeps {
  catalogue?: Catalogue;
  /** One fetch for Turnstile, GitHub and Resend. Tests inject a mock. */
  fetch?: typeof fetch;
  now?: () => Date;
}

export { GITHUB_REPO, ISSUE_LABEL };
export const REPORT_TYPES = ['design', 'wording', 'order', 'broken'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];
export const RATE_SCOPE = 'report';
export const MAX_PER_HOUR = 5;
export const LIMITS = { message: 4000, page: 300, name: 100, viewport: 15 } as const;
export const MAX_SCREENSHOT_BYTES = 3 * 1024 * 1024;
/** Text fields and multipart framing on top of the screenshot; larger bodies are refused before parsing. */
export const MAX_BODY_BYTES = MAX_SCREENSHOT_BYTES + 64 * 1024;
export const TITLE_MESSAGE_CHARS = 70;
const GITHUB_TIMEOUT_MS = 10_000;

/** New visitor-facing strings (not site copy), kept together like CHECKOUT_TEXT. See DECISIONS.md [C-13]. */
export const REPORT_TEXT = {
  received: 'Thank you. Your report was received.',
  receivedNotFiled: 'Your report was received, but it was not filed as an issue. The owner has been emailed.',
  unavailable: 'Reports are not available right now.',
  verification: 'Verification failed. Please try again.',
  verificationDown: 'Verification is not available right now. Please try again.',
  tooMany: 'Too many reports. Please try again later.',
  notSent: 'Your report could not be sent. Please try again.',
  screenshotFailed: 'The screenshot could not be saved. Please try again without it.',
  unreadable: 'Could not read the request.',
  method: 'Method not allowed',
} as const;

/** Labels in the owner's notification and the issue (internal wording, not site copy). */
export const REPORT_LABELS = {
  intro: 'New report from the website report form.',
  type: 'Type', page: 'Page', viewport: 'Viewport', name: 'Name', screenshot: 'Screenshot', issue: 'Issue',
  id: 'Report id', received: 'Received', message: 'Message', details: 'Details', reporter: 'Reporter email',
  notFiledNoToken: 'This report was not filed as an issue because no GitHub token is set.',
  notFiledError: 'This report was not filed as an issue because GitHub returned an error.',
  screenshotNote: `private link, valid ${REPORT_LINK_DAYS} days`,
} as const;

export class ReportInputError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

export interface ReportInput {
  type: ReportType; message: string; page: string; name: string; viewport: string;
  screenshot: { bytes: Uint8Array; contentType: ImageType; fileName: string } | null;
}

// ---------------------------------------------------------------- validation

const ALLOWED_IMAGES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type ImageType = (typeof ALLOWED_IMAGES)[number];
const EXTENSION: Record<ImageType, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
// Single-line fields also refuse line and paragraph separators.
const LINE_BREAK = /[\r\n\u0085\u2028\u2029]/;

/** The image type the bytes really are (PNG, JPEG or WebP signature), else null. */
export function detectImageType(b: Uint8Array): ImageType | null {
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 12 && String.fromCharCode(...b.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...b.subarray(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}

/** A file name safe for an R2 key and a Content-Disposition header: ASCII letters, digits, "." "_" "-" only; the extension is the real type's. */
export function safeFileName(original: string, type: ImageType): string {
  const base = original.split(/[\\/]/).pop() ?? '';
  const stem = base.replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/\.{2,}/g, '_').replace(/^[._-]+|[._-]+$/g, '').slice(0, 60);
  return `${stem || 'screenshot'}.${EXTENSION[type]}`;
}

function textField(fd: FormData, key: 'message' | 'page' | 'name' | 'viewport', required: boolean): string {
  const raw = fd.get(key);
  if (raw === null || raw === '') {
    if (required) throw new ReportInputError(`${key} is required`);
    return '';
  }
  if (typeof raw !== 'string') throw new ReportInputError(`${key} is not valid`);
  const s = (key === 'message' ? raw.replace(/\r\n?/g, '\n') : raw).trim();
  if (!s) {
    if (required) throw new ReportInputError(`${key} is required`);
    return '';
  }
  if (s.length > LIMITS[key]) throw new ReportInputError(`${key} is too long`);
  if (CONTROL.test(s) || (key !== 'message' && LINE_BREAK.test(s))) throw new ReportInputError(`${key} is not valid`);
  return s;
}

export async function validateReport(fd: FormData): Promise<ReportInput> {
  const type = fd.get('type');
  if (typeof type !== 'string' || !(REPORT_TYPES as readonly string[]).includes(type)) throw new ReportInputError('type is not valid');
  const message = textField(fd, 'message', true);
  const page = textField(fd, 'page', true);
  if (!(/^\/(?!\/)\S*$/.test(page) || (/^https?:\/\/\S+$/i.test(page) && URL.canParse(page)))) throw new ReportInputError('page is not valid');
  const name = textField(fd, 'name', false);
  const viewport = textField(fd, 'viewport', false);
  if (viewport && !/^\d{2,5}x\d{2,5}$/.test(viewport)) throw new ReportInputError('viewport is not valid');

  // An empty file part is what a browser sends when no file was chosen.
  const files = fd.getAll('screenshot').filter((v): v is File => typeof v !== 'string' && v.size > 0);
  if (fd.getAll('screenshot').some((v) => typeof v === 'string' && v !== '')) throw new ReportInputError('screenshot is not valid');
  if (files.length > 1) throw new ReportInputError('only one screenshot is allowed');
  let screenshot: ReportInput['screenshot'] = null;
  if (files.length === 1) {
    const f = files[0];
    if (f.size > MAX_SCREENSHOT_BYTES) throw new ReportInputError('screenshot is too large', 413);
    if (!(ALLOWED_IMAGES as readonly string[]).includes(f.type)) throw new ReportInputError('screenshot must be a PNG, JPEG or WebP image');
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (bytes.length > MAX_SCREENSHOT_BYTES) throw new ReportInputError('screenshot is too large', 413);
    const real = detectImageType(bytes);
    if (!real) throw new ReportInputError('screenshot must be a PNG, JPEG or WebP image');
    screenshot = { bytes, contentType: real, fileName: safeFileName(f.name, real) };
  }
  return { type: type as ReportType, message, page, name, viewport, screenshot };
}

// ---------------------------------------------------------------- issue and email text

/** Inline code span that survives backticks inside the text (single-line input). */
export function codeSpan(s: string): string {
  const longest = Math.max(0, ...(s.match(/`+/g) ?? []).map((r) => r.length));
  const fence = '`'.repeat(longest + 1);
  return /^`|`$/.test(s) ? `${fence} ${s} ${fence}` : `${fence}${s}${fence}`;
}

/** Fenced code block with a fence longer than any backtick or tilde run in the text, so nothing inside can close it. */
export function fenceBlock(s: string): string {
  const longest = Math.max(2, ...(s.match(/[`~]{3,}/g) ?? []).map((r) => r.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}text\n${s}\n${fence}`;
}

/** "[<type>] " plus the first 70 characters of the message, on one line, with "@" defused so a title cannot mention anyone. */
export function issueTitle(type: ReportType, message: string): string {
  const head = Array.from(message.replace(/\s+/g, ' ').trim()).slice(0, TITLE_MESSAGE_CHARS).join('').trim();
  return `[${type}] ${head}`.replace(/@/g, '@​');
}

export interface ReportRecord {
  id: string; type: ReportType; message: string; page: string; viewport: string; name: string; createdAt: string;
  /** C-21: the signed-in reporter's address (an ADMIN_EMAILS address), or null for an anonymous report. */
  reporter?: string | null;
}

/**
 * Issue body: the report metadata (an HTML comment GitHub does not show: report id and reporter, C-21), the message
 * in a code fence (no mentions, no headings, no links), then a short details list.
 */
export function issueBody(r: ReportRecord, screenshotUrl: string | null): string {
  const L = REPORT_LABELS;
  const lines = [reportMeta(r.id, r.reporter ?? null), fenceBlock(r.message), '', `**${L.details}**`, '', `- ${L.page}: ${codeSpan(r.page)}`];
  if (r.viewport) lines.push(`- ${L.viewport}: ${codeSpan(r.viewport)}`);
  if (r.name) lines.push(`- ${L.name}: ${codeSpan(r.name)}`);
  if (r.reporter) lines.push(`- ${L.reporter}: ${codeSpan(r.reporter)}`);
  if (screenshotUrl) lines.push(`- ${L.screenshot}: [${L.screenshotNote}](${screenshotUrl})`);
  lines.push(`- ${L.id}: ${codeSpan(r.id)}`, `- ${L.received}: ${codeSpan(r.createdAt)}`);
  return lines.join('\n');
}

export function ownerEmailFor(r: ReportRecord, screenshotUrl: string | null, issue: { url: string | null; reason: 'no_token' | 'error' | null }) {
  const L = REPORT_LABELS;
  const rows: [string, string][] = [[L.type, r.type], [L.page, r.page]];
  if (r.viewport) rows.push([L.viewport, r.viewport]);
  if (r.name) rows.push([L.name, r.name]);
  if (r.reporter) rows.push([L.reporter, r.reporter]);
  rows.push([L.id, r.id], [L.received, r.createdAt]);
  const links: { label: string; url: string }[] = [];
  if (issue.url) links.push({ label: L.issue, url: issue.url });
  if (screenshotUrl) links.push({ label: `${L.screenshot} (${L.screenshotNote})`, url: screenshotUrl });
  const blocks: Block[] = [{ t: 'p', text: L.intro }, { t: 'kv', rows }];
  if (links.length) blocks.push({ t: 'links', items: links });
  if (!issue.url) blocks.push({ t: 'p', text: issue.reason === 'no_token' ? L.notFiledNoToken : L.notFiledError });
  blocks.push({ t: 'p', text: `${L.message}:` }, { t: 'p', text: r.message });
  return { subject: `Site report: ${r.type}`, ...renderBlocks(blocks) };
}

// ---------------------------------------------------------------- GitHub

/** POSTs one issue. Returns its URL ('' when GitHub did not say), or null on any failure. Never logs the token or the body. */
export async function createGithubIssue(
  env: Pick<ReportEnv, 'GITHUB_ISSUES_TOKEN' | 'GITHUB_API_BASE'>, issue: { title: string; body: string; labels: string[] }, f: typeof fetch,
): Promise<string | null> {
  const token = env.GITHUB_ISSUES_TOKEN?.trim();
  if (!token) return null;
  try {
    const res = await f(`${githubApiBase(env)}/repos/${GITHUB_REPO}/issues`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28',
        'content-type': 'application/json', 'user-agent': 'epmusic-site-report',
      },
      body: JSON.stringify(issue),
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    });
    if (res.status !== 201) {
      console.error('[report] GitHub issue failed', res.status);
      return null;
    }
    const j = (await res.json().catch(() => ({}))) as { html_url?: unknown };
    return typeof j.html_url === 'string' && /^https?:\/\//i.test(j.html_url) ? j.html_url : '';
  } catch (e) {
    console.error('[report] GitHub issue failed', (e as Error).name);
    return null;
  }
}

// ---------------------------------------------------------------- handler

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', ...headers },
  });
const fail = (error: string, status: number, headers: Record<string, string> = {}) => json({ ok: false, error }, status, headers);

/** C-21: the "your report has arrived" status email to the signed-in reporter. Best effort; audited when sent. */
async function sendReceipt(env: ReportEnv, to: string, r: ReportRecord, reference: string, f: typeof fetch, now: Date): Promise<void> {
  try {
    await sendStatusEmail(env, to, 'received', { reference, manageUrl: `${siteOrigin(env)}/manage/#reports`, excerpt: r.message },
      { idempotencyKey: `report-receipt_${r.id}`, fetch: f });
    await audit(env.DB, to, 'status-email', `${r.id} ${reference} received`, now);
  } catch (e) {
    console.error('[report] receipt email failed', r.id, (e as Error).message);
  }
}

/** What a filed report returns to the caller (and the JSON body of POST /api/report, after `ok: true`). */
export interface FiledReport { filed: boolean; emailed: boolean; id: string; reference: string; tracked: boolean; message: string }

/**
 * Steps 7 to 11 of the handler: the D1 row, the GitHub issue, the owner's email and the reporter's receipt. Shared with the
 * signed-in report assistant (manage-assistant.ts), which has already checked the session. Null when neither the issue nor the
 * email worked, so the caller can ask the visitor to retry.
 */
export async function fileReport(
  env: ReportEnv, record: ReportRecord, screenshot: { key: string | null; url: string | null }, f: typeof fetch, now: Date, catalogueOverride?: Catalogue,
): Promise<FiledReport | null> {
  const { id, reporter } = record;
  const githubOn = !!env.GITHUB_ISSUES_TOKEN?.trim();
  const emailOn = !!(typeof env.RESEND_API_KEY === 'string' && env.RESEND_API_KEY.trim());
  // The row first, so the screenshot link (which checks it) works as soon as anyone has it.
  let stored = true;
  try {
    await env.DB.prepare(
      'INSERT INTO reports (id, type, message, page, viewport, name, screenshot_key, issue_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)',
    ).bind(id, record.type, record.message, record.page, record.viewport || null, record.name || null, screenshot.key, record.createdAt).run();
  } catch (e) {
    stored = false;
    console.error('[report] could not store the report row', id, (e as Error).message);
  }

  const issueUrl = githubOn
    ? await createGithubIssue(env, { title: issueTitle(record.type, record.message), body: issueBody(record, screenshot.url), labels: [ISSUE_LABEL, record.type, STATUS_LABELS.received] }, f)
    : null;
  const filed = issueUrl !== null;
  if (filed && issueUrl && stored) {
    await env.DB.prepare('UPDATE reports SET issue_url = ? WHERE id = ?').bind(issueUrl, id).run()
      .catch((e) => console.error('[report] could not save the issue url', id, (e as Error).message));
  }

  let emailed = false;
  try {
    const catalogue = catalogueOverride ?? getCatalogue();
    const to = env.OWNER_EMAIL?.trim() || emailSettingsOf(catalogue).contactEmail;
    await sendEmail(env, { to, ...ownerEmailFor(record, screenshot.url, { url: issueUrl || null, reason: githubOn ? 'error' : 'no_token' }) },
      { idempotencyKey: `report_${id}`, fetch: f });
    emailed = true;
  } catch (e) {
    console.error('[report] owner email failed', id, (e as Error).message);
  }

  if (!filed && !emailed) {
    console.error('[report] neither the issue nor the email worked; the visitor is asked to retry', id, stored ? '(row kept in D1)' : '(not stored)');
    return null;
  }
  const n = issueNumberOf(issueUrl);
  const reference = n ? `#${n}` : id;
  if (reporter && emailOn) await sendReceipt(env, reporter, record, reference, f, now);
  return { filed, emailed, id, reference, tracked: !!reporter, message: filed ? REPORT_TEXT.received : REPORT_TEXT.receivedNotFiled };
}

export async function handleReport(request: Request, env: ReportEnv, deps: ReportDeps = {}): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response(REPORT_TEXT.method, { status: 405, headers: { allow: 'POST', 'content-type': 'text/plain; charset=utf-8', 'x-robots-tag': 'noindex' } });
  }
  const f = deps.fetch ?? globalThis.fetch;
  const now = deps.now?.() ?? new Date();

  const githubOn = !!env.GITHUB_ISSUES_TOKEN?.trim();
  const emailOn = !!(typeof env.RESEND_API_KEY === 'string' && env.RESEND_API_KEY.trim());
  if (!env.TURNSTILE_SECRET_KEY || !env.DB || (!githubOn && !emailOn)) {
    console.error('[report] not configured (Turnstile secret, DB, and one of GITHUB_ISSUES_TOKEN / RESEND_API_KEY are needed)');
    return fail(REPORT_TEXT.unavailable, 500);
  }

  let id: string | null = null;
  let screenshotKey: string | null = null;
  try {
    const declared = Number(request.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) throw new ReportInputError('screenshot is too large', 413);
    let fd: FormData;
    try {
      fd = await request.formData();
    } catch {
      throw new ReportInputError(REPORT_TEXT.unreadable);
    }

    const ip = request.headers.get('cf-connecting-ip');
    const ts = await verifyTurnstile(env.TURNSTILE_SECRET_KEY, fd.get('cf-turnstile-response'), ip, f, turnstileUrl(env, TURNSTILE_VERIFY_URL));
    if (ts === 'failed') return fail(REPORT_TEXT.verification, 400);
    if (ts === 'unavailable') return fail(REPORT_TEXT.verificationDown, 503);

    const input = await validateReport(fd);

    const hashes = [await sha256Hex(`ip:${ip ?? 'unknown'}`)];
    if (await isLimited(env.DB, RATE_SCOPE, hashes, MAX_PER_HOUR, 3600)) return fail(REPORT_TEXT.tooMany, 429, { 'retry-after': '3600' });
    await recordHits(env.DB, RATE_SCOPE, hashes);

    id = `${REPORT_ID_PREFIX}${crypto.randomUUID()}`;
    // The reporter is only ever a signed-in admin (never an address typed into the form), so status emails cannot be aimed at anyone else.
    const reporter = await sessionEmail(request, env, now).catch(() => null);
    const record: ReportRecord = {
      id, type: input.type, message: input.message, page: input.page, viewport: input.viewport, name: input.name, createdAt: now.toISOString(), reporter,
    };

    // Screenshot: private R2 object plus a signed link. Any failure here is an error, so nobody thinks it was saved.
    let screenshotUrl: string | null = null;
    if (input.screenshot) {
      try {
        if (!env.DELIVERABLES) throw new Error('DELIVERABLES binding missing');
        const key = reportKey(id, input.screenshot.fileName);
        const link = await signReportLink(id, key, env, now); // config errors surface before anything is written
        await env.DELIVERABLES.put(key, input.screenshot.bytes, { httpMetadata: { contentType: input.screenshot.contentType } });
        screenshotKey = key;
        screenshotUrl = link.url;
      } catch (e) {
        console.error('[report] screenshot not stored', (e as Error).message);
        return fail(REPORT_TEXT.screenshotFailed, 500);
      }
    }

    const result = await fileReport(env, record, { key: screenshotKey, url: screenshotUrl }, f, now, deps.catalogue);
    if (!result) return fail(REPORT_TEXT.notSent, 502);
    return json({ ok: true, ...result });
  } catch (e) {
    if (e instanceof ReportInputError) return fail(e.message, e.status);
    console.error('[report] failed', id ?? '', (e as Error).message);
    return fail(REPORT_TEXT.notSent, 500);
  }
}
