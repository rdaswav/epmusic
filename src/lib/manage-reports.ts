// Sent reports for the client's administration (A-21): a read-only list of what Elisa and others sent from /report
// (the reports table, migration 0005). Never returns screenshot_key or any R2 key: a screenshot is only a boolean.
// The message is trimmed to 400 characters here; the page shows the first 160. Newest first, 25 a page, with a
// cursor on (created_at, id) so a report that arrives between two pages does not shift the list.
// C-21: each report also carries its id (for the decision and reply routes), a plain-language status, the preview
// address, the "For Elisa:" text and the client-visible thread, read from GitHub by manage-feedback.ts. GitHub
// addresses are never returned (issueUrl is always null), so nothing on the page sends Elisa to GitHub. Without the
// token, or when GitHub fails, the list still comes from D1 and `github` says "off" or "unavailable".
// Shape: deliverables/H-manage-api.md.
import { fail, json, logLine, type AdminEnv } from './admin-auth';
import { DECIDABLE, STATUS_TEXT, WAITING, type StatusKey } from './feedback';
import { githubOn, issueNumberOf, type GithubEnv } from './github';
import { b64urlDecode, b64urlEncode } from './links';
import { loadIssueViews, type IssueView } from './manage-feedback';

export const REPORTS_PAGE = 25;
/** The most of a message the API returns (characters, not bytes). */
export const REPORT_MESSAGE_MAX = 400;
const ID_RE = /^[A-Za-z0-9_-]{1,255}$/;

/** Messages for the Sent reports API (new wording, needs the client's approval; DECISIONS.md [A-21]). */
export const REPORTS_TEXT = {
  badCursor: 'That page of results is not valid any more. Please start again.',
} as const;

export interface ReportsEnv extends AdminEnv, GithubEnv {}

interface ReportRow {
  id: string;
  type: string;
  message: string;
  page: string;
  screenshot_key: string | null;
  issue_url: string | null;
  created_at: string;
}

/** The first `max` characters (code points, so an emoji is never cut in half). */
export function firstChars(s: string, max: number): string {
  return Array.from(s).slice(0, max).join('');
}

/** One report for the page. `view` is GitHub's side (C-21); without it the status comes from D1 alone. */
export function summarise(row: ReportRow, view?: IssueView | null) {
  const n = issueNumberOf(row.issue_url);
  const status: StatusKey = view?.status ?? (n ? 'received' : 'not-filed');
  return {
    id: row.id,
    created: row.created_at,
    type: row.type,
    page: row.page,
    message: firstChars(String(row.message ?? '').trim(), REPORT_MESSAGE_MAX),
    hasScreenshot: typeof row.screenshot_key === 'string' && row.screenshot_key !== '',
    /** C-21: always null. Elisa is never sent to GitHub; `reference` names the report instead. */
    issueUrl: null,
    reference: n ? `#${n}` : null,
    /** The team's short title ("Edit sample tracks"), or null until the report is triaged. */
    title: view?.title ?? null,
    status,
    statusText: STATUS_TEXT[status],
    waiting: WAITING.includes(status),
    previewUrl: view?.previewUrl ?? null,
    forElisa: view?.forElisa ?? null,
    thread: view?.thread ?? [],
    canDecide: !!view && DECIDABLE.includes(status),
    canReply: !!view,
  };
}

const encodeCursor = (r: ReportRow) => b64urlEncode(new TextEncoder().encode(JSON.stringify([r.created_at, r.id])));
function decodeCursor(s: string): [string, string] | null {
  const b = b64urlDecode(s);
  if (!b) return null;
  try {
    const v = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(b)) as unknown;
    return Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && typeof v[1] === 'string' && ID_RE.test(v[1]) && v[0].length <= 40 ? [v[0], v[1]] : null;
  } catch { return null; }
}

/** GET /api/manage/reports?cursor= (read-only; the session and allowlist check happen in manage-handler.ts). */
export async function handleListReports(request: Request, env: ReportsEnv, deps: { fetch?: typeof fetch } = {}): Promise<Response> {
  const cursorRaw = new URL(request.url).searchParams.get('cursor') ?? '';
  const cursor = cursorRaw ? decodeCursor(cursorRaw) : null;
  if (cursorRaw && !cursor) return fail('bad_request', REPORTS_TEXT.badCursor, 400);

  const args: unknown[] = [];
  let where = '';
  if (cursor) {
    where = 'WHERE (created_at < ? OR (created_at = ? AND id < ?))';
    args.push(cursor[0], cursor[0], cursor[1]);
  }
  const sql = `SELECT id, type, message, page, screenshot_key, issue_url, created_at FROM reports ${where} ORDER BY created_at DESC, id DESC LIMIT ?`;
  const rows = (await env.DB.prepare(sql).bind(...args, REPORTS_PAGE + 1).all<ReportRow>()).results;
  const page = rows.slice(0, REPORTS_PAGE);
  const more = rows.length > REPORTS_PAGE;

  let gh: 'ok' | 'off' | 'unavailable' = githubOn(env) ? 'ok' : 'off';
  let views = new Map<number, IssueView>();
  let waiting: number | null = null;
  if (gh === 'ok') {
    try {
      const numbers = page.map((r) => issueNumberOf(r.issue_url)).filter((n): n is number => n !== null);
      ({ views, waiting } = await loadIssueViews(env, deps.fetch ?? globalThis.fetch, numbers));
    } catch (e) {
      gh = 'unavailable';
      logLine({ outcome: 'github_failed', call: 'reports', error: (e as Error).message });
    }
  }
  return json({
    ok: true,
    nextCursor: more && page.length ? encodeCursor(page[page.length - 1]!) : null,
    github: gh,
    /** Report issues waiting for Elisa (a question, or a change to look at), across all of them; null without GitHub. */
    waiting,
    reports: page.map((r) => {
      const n = issueNumberOf(r.issue_url);
      return summarise(r, n ? views.get(n) : null);
    }),
  });
}
