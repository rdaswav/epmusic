// Sent reports for the client's administration (A-21): a read-only list of what Elisa and others sent from /report
// (the reports table, migration 0005). Never returns screenshot_key or any R2 key: a screenshot is only a boolean.
// The message is trimmed to 400 characters here; the page shows the first 160. Newest first, 25 a page, with a
// cursor on (created_at, id) so a report that arrives between two pages does not shift the list.
// Shape: deliverables/H-manage-api.md.
import { fail, json, type AdminEnv } from './admin-auth';
import { b64urlDecode, b64urlEncode } from './links';

export const REPORTS_PAGE = 25;
/** The most of a message the API returns (characters, not bytes). */
export const REPORT_MESSAGE_MAX = 400;
const ID_RE = /^[A-Za-z0-9_-]{1,255}$/;
/** An issue link is only passed on when it points at GitHub over https (the handler stores GitHub's html_url). */
const ISSUE_RE = /^https:\/\/github\.com\/[^\s]+$/;

/** Messages for the Sent reports API (new wording, needs the client's approval; DECISIONS.md [A-21]). */
export const REPORTS_TEXT = {
  badCursor: 'That page of results is not valid any more. Please start again.',
} as const;

export interface ReportsEnv extends AdminEnv {}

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

export function summarise(row: ReportRow) {
  const issue = typeof row.issue_url === 'string' && ISSUE_RE.test(row.issue_url) ? row.issue_url : null;
  return {
    created: row.created_at,
    type: row.type,
    page: row.page,
    message: firstChars(String(row.message ?? '').trim(), REPORT_MESSAGE_MAX),
    hasScreenshot: typeof row.screenshot_key === 'string' && row.screenshot_key !== '',
    issueUrl: issue,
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
export async function handleListReports(request: Request, env: ReportsEnv): Promise<Response> {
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
  return json({
    ok: true,
    nextCursor: more && page.length ? encodeCursor(page[page.length - 1]!) : null,
    reports: page.map(summarise),
  });
}
