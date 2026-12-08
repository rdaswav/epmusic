// The feedback loop inside /api/manage/ (C-21, deliverables/I-feedback-loop.md section 3 piece 4; shapes in
// deliverables/H-manage-api.md "Feedback loop"). Everything here runs behind manage-handler.ts: the session, the
// ADMIN_EMAILS allowlist, the same-origin and Content-Type checks for writes; this module adds a rate limit per
// signed-in address for writes and an audit row for every decision and reply.
//
// GitHub is reached only from the Worker, with GITHUB_ISSUES_TOKEN. Nothing returned here points at GitHub: no issue
// or pull request address, no internal comment, only the client-visible thread, the "For Elisa:" text and preview
// addresses on workers.dev or the site itself. Without the token (or when GitHub fails) the reports list still works
// from D1 alone and says so (`github: "off" | "unavailable"`); decisions and replies answer 503 / 502.
//
// Wording: NEW WORDING NEEDING CLIENT APPROVAL (DECISIONS.md [C-21], golden/allowlist.json).
import { audit, fail, json, logLine, MANAGE_TEXT, readJson, type AdminEnv } from './admin-auth';
import {
  DECIDABLE, DECISION_TEXT, forElisaOf, fromClientBody, ISSUE_LABEL, latestPreview, linkedIssues, parseReportMeta, previewLinkIn,
  shortTitleOf, STATUS_LABELS, STATUS_TEXT, statusOf, threadOf, WAITING, type Decision, type StatusKey, type ThreadEntry,
} from './feedback';
import {
  addLabels, asNumber, asString, github, githubOk, githubOn, GITHUB_REPO, issueNumberOf, labelNames, postComment, removeLabel,
  type GhComment, type GhIssue, type GhPull, type GithubEnv,
} from './github';
import { isLimited, recordHits, sha256Hex } from './rate-limit';

export interface FeedbackEnv extends AdminEnv, GithubEnv {}

export const FEEDBACK_TEXT = {
  noReport: 'That report was not found.',
  notFiled: 'This report was sent by email only, so it cannot be answered here.',
  unavailable: 'This is not available right now. Please try again later.',
  githubDown: 'This could not be sent just now. Please try again in a few minutes.',
  notReady: 'There is no change to look at yet for this report.',
  decisionInvalid: 'Please choose Looks good or Needs more work.',
  noteRequired: 'Please say what needs more work.',
  noteTooLong: 'Your note is too long. Please keep it under 2000 characters.',
  messageRequired: 'Please write a message.',
  messageTooLong: 'Your message is too long. Please keep it under 4000 characters.',
  textInvalid: 'Your text has characters that cannot be sent. Please remove them and try again.',
  approved: 'Thank you. You said it looks good.',
  changesRequested: 'Thank you. Your note has been sent.',
  replySent: 'Thank you. Your message has been sent.',
  changesUnavailable: 'The list of changes is not available right now. Please try again later.',
} as const;

export const NOTE_MAX = 2000;
export const REPLY_MAX = 4000;
/** Decisions and replies per signed-in address per hour. */
export const WRITES_PER_HOUR = 30;
export const CHANGES_LIMIT = 50;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

// ---------------------------------------------------------------- reading GitHub

export interface IssueView {
  number: number;
  /** The team's two or three word title, or null (see shortTitleOf). */
  title: string | null;
  status: StatusKey;
  previewUrl: string | null;
  forElisa: string | null;
  thread: ThreadEntry[];
}

interface Pulls { all: GhPull[] }

/** The pull request that best describes an issue: the newest open one that closes it, else the newest merged one. */
function pullFor(pulls: GhPull[], n: number): GhPull | null {
  const linked = pulls.filter((p) => linkedIssues(p.body, GITHUB_REPO).includes(n));
  const by = (a: GhPull, b: GhPull) => asString(b.updated_at).localeCompare(asString(a.updated_at));
  return linked.filter((p) => p.state === 'open').sort(by)[0] ?? linked.filter((p) => asString(p.merged_at)).sort(by)[0] ?? null;
}

async function listPulls(env: GithubEnv, f: typeof fetch, state: 'open' | 'closed' | 'all', perPage = 50): Promise<GhPull[]> {
  const d = await githubOk<GhPull[]>(env, f, 'GET', `/pulls?state=${state}&sort=updated&direction=desc&per_page=${perPage}`);
  return Array.isArray(d) ? d : [];
}

async function issueComments(env: GithubEnv, f: typeof fetch, n: number): Promise<GhComment[]> {
  const d = await githubOk<GhComment[]>(env, f, 'GET', `/issues/${n}/comments?per_page=100`);
  return Array.isArray(d) ? d : [];
}

export function viewOf(issue: GhIssue, comments: GhComment[], pulls: Pulls, siteUrl?: string): IssueView {
  const n = asNumber(issue.number)!;
  const pr = pullFor(pulls.all, n);
  return {
    number: n,
    title: shortTitleOf(issue.title),
    status: statusOf(labelNames(issue.labels), asString(issue.state)),
    previewUrl: latestPreview(comments, siteUrl) ?? (pr?.state === 'open' ? previewLinkIn(asString(pr.body), siteUrl) : null),
    forElisa: pr ? forElisaOf(pr.body) : null,
    thread: threadOf(comments),
  };
}

/**
 * GitHub's view of the given issues: one call for the latest 100 report issues, one for recent pull requests, one
 * per issue that has comments (at most a page of 25), one per issue missing from the first call. Throws on any
 * GitHub failure so the caller can fall back to D1 alone.
 */
export async function loadIssueViews(env: FeedbackEnv, f: typeof fetch, numbers: number[]): Promise<{ views: Map<number, IssueView>; waiting: number }> {
  const listed = await githubOk<GhIssue[]>(env, f, 'GET', `/issues?labels=${encodeURIComponent(ISSUE_LABEL)}&state=all&sort=created&direction=desc&per_page=100`);
  const issues = new Map<number, GhIssue>();
  for (const i of Array.isArray(listed) ? listed : []) {
    const n = asNumber(i.number);
    if (n && !i.pull_request) issues.set(n, i);
  }
  const waiting = [...issues.values()].filter((i) => WAITING.includes(statusOf(labelNames(i.labels), asString(i.state)))).length;
  for (const n of numbers) {
    if (issues.has(n)) continue;
    const r = await github<GhIssue>(env, f, 'GET', `/issues/${n}`);
    if (r.status === 200 && r.data && !r.data.pull_request && labelNames(r.data.labels).includes(ISSUE_LABEL)) issues.set(n, r.data);
  }
  const pulls: Pulls = { all: numbers.length ? await listPulls(env, f, 'all') : [] };
  const views = new Map<number, IssueView>();
  for (const n of numbers) {
    const issue = issues.get(n);
    if (!issue) continue;
    const comments = typeof issue.comments === 'number' && issue.comments === 0 ? [] : await issueComments(env, f, n);
    views.set(n, viewOf(issue, comments, pulls, env.SITE_URL));
  }
  return { views, waiting };
}

// ---------------------------------------------------------------- writes: shared checks

interface ReportRef { id: string; issue_url: string | null }

type Ready = { ok: true; n: number; issue: GhIssue; labels: string[]; status: StatusKey } | { ok: false; response: Response };

/** Report row, issue number, GitHub configured, issue readable and really this report's. */
async function reportIssue(id: string, env: FeedbackEnv, f: typeof fetch): Promise<Ready> {
  const row = await env.DB.prepare('SELECT id, issue_url FROM reports WHERE id = ?').bind(id).first<ReportRef>();
  if (!row) return { ok: false, response: fail('not_found', FEEDBACK_TEXT.noReport, 404) };
  const n = issueNumberOf(row.issue_url);
  if (!n) return { ok: false, response: fail('not_filed', FEEDBACK_TEXT.notFiled, 409) };
  if (!githubOn(env)) return { ok: false, response: fail('feedback_unavailable', FEEDBACK_TEXT.unavailable, 503) };
  let r;
  try {
    r = await github<GhIssue>(env, f, 'GET', `/issues/${n}`);
  } catch (e) {
    logLine({ outcome: 'github_failed', call: 'issue', error: (e as Error).name });
    return { ok: false, response: fail('github_unavailable', FEEDBACK_TEXT.githubDown, 502) };
  }
  if (r.status !== 200 || !r.data) {
    logLine({ outcome: 'github_failed', call: 'issue', status: r.status });
    return { ok: false, response: fail('github_unavailable', FEEDBACK_TEXT.githubDown, 502) };
  }
  const labels = labelNames(r.data.labels);
  // The issue must be a report issue that names this report in its first line: a stored address can never point the
  // site at an unrelated issue or pull request.
  if (r.data.pull_request || !labels.includes(ISSUE_LABEL) || parseReportMeta(r.data.body)?.id !== row.id) {
    logLine({ outcome: 'issue_mismatch', report: row.id });
    return { ok: false, response: fail('not_filed', FEEDBACK_TEXT.notFiled, 409) };
  }
  return { ok: true, n, issue: r.data, labels, status: statusOf(labels, asString(r.data.state)) };
}

async function limited(env: FeedbackEnv, email: string): Promise<Response | null> {
  const h = await sha256Hex(`manage:feedback:${email}`);
  if (await isLimited(env.DB, 'manage-feedback', [h], WRITES_PER_HOUR, 3600)) return fail('rate_limited', MANAGE_TEXT.tooMany, 429, { 'retry-after': '3600' });
  await recordHits(env.DB, 'manage-feedback', [h]);
  return null;
}

type TextCheck = { ok: true; text: string } | { ok: false; response: Response };
function textOf(v: unknown, max: number, required: boolean, missing: string, tooLong: string): TextCheck {
  if (v !== undefined && v !== null && typeof v !== 'string') return { ok: false, response: fail('bad_request', MANAGE_TEXT.badRequest, 400) };
  const s = typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim() : '';
  if (!s && required) return { ok: false, response: fail('text_required', missing, 400) };
  if (Array.from(s).length > max) return { ok: false, response: fail('text_too_long', tooLong, 400) };
  if (CONTROL.test(s)) return { ok: false, response: fail('text_invalid', FEEDBACK_TEXT.textInvalid, 400) };
  return { ok: true, text: s };
}

const githubDown = (call: string, e: unknown) => {
  logLine({ outcome: 'github_failed', call, error: (e as Error).message });
  return fail('github_unavailable', FEEDBACK_TEXT.githubDown, 502);
};

// ---------------------------------------------------------------- POST /api/manage/reports/<id>/decision

export interface FeedbackDeps { fetch?: typeof fetch; now?: () => Date }

export async function handleDecision(request: Request, id: string, env: FeedbackEnv, email: string, deps: FeedbackDeps): Promise<Response> {
  const body = await readJson(request);
  if (typeof body === 'string') return fail('bad_request', body, 400);
  if ('tooLarge' in body) return fail('too_large', MANAGE_TEXT.badRequest, 413);
  const decision = body.decision;
  if (decision !== 'approve' && decision !== 'changes') return fail('decision_invalid', FEEDBACK_TEXT.decisionInvalid, 400);
  const note = textOf(body.note, NOTE_MAX, decision === 'changes', FEEDBACK_TEXT.noteRequired, FEEDBACK_TEXT.noteTooLong);
  if (!note.ok) return note.response;

  const f = deps.fetch ?? globalThis.fetch;
  const now = deps.now?.() ?? new Date();
  const limit = await limited(env, email);
  if (limit) return limit;
  const ready = await reportIssue(id, env, f);
  if (!ready.ok) return ready.response;
  if (!DECIDABLE.includes(ready.status)) return fail('not_ready', FEEDBACK_TEXT.notReady, 409);

  const add = decision === 'approve' ? STATUS_LABELS.approved : STATUS_LABELS.changesRequested;
  const drop = decision === 'approve' ? STATUS_LABELS.changesRequested : STATUS_LABELS.approved;
  // The issue first (its labels are what the admin area shows), then her words; both must work.
  try {
    await removeLabel(env, f, ready.n, drop);
    await addLabels(env, f, ready.n, [add]);
    await postComment(env, f, ready.n, fromClientBody({ decision: decision as Decision, text: note.text }));
  } catch (e) {
    return githubDown('decision', e);
  }
  // Then every open pull request that closes the issue, so merge-approved.yml sees the decision. A failure here is
  // recorded for the owner and does not undo what Elisa sees: the owner can still label or merge by hand.
  const prs: number[] = [];
  let prProblem = '';
  try {
    for (const p of await listPulls(env, f, 'open', 100)) {
      const pn = asNumber(p.number);
      if (!pn || !linkedIssues(p.body, GITHUB_REPO).includes(ready.n)) continue;
      await removeLabel(env, f, pn, drop);
      await addLabels(env, f, pn, [add]);
      prs.push(pn);
    }
  } catch (e) {
    prProblem = '; the pull request labels could not be changed';
    logLine({ outcome: 'github_failed', call: 'decision-pr-labels', error: (e as Error).message });
  }
  await audit(env.DB, email, 'report-decision',
    `${id} #${ready.n} ${decision === 'approve' ? 'looks good' : 'needs more work'}${note.text ? ` with a note (${Array.from(note.text).length} characters)` : ''}` +
    `${prs.length ? `; pull requests ${prs.map((p) => `#${p}`).join(', ')}` : ''}${prProblem}`, now);
  const status: StatusKey = decision === 'approve' ? 'approved' : 'changes-requested';
  return json({ ok: true, message: decision === 'approve' ? FEEDBACK_TEXT.approved : FEEDBACK_TEXT.changesRequested, status, statusText: STATUS_TEXT[status], decision: DECISION_TEXT[decision as Decision] });
}

// ---------------------------------------------------------------- POST /api/manage/reports/<id>/reply

export async function handleReply(request: Request, id: string, env: FeedbackEnv, email: string, deps: FeedbackDeps): Promise<Response> {
  const body = await readJson(request);
  if (typeof body === 'string') return fail('bad_request', body, 400);
  if ('tooLarge' in body) return fail('too_large', MANAGE_TEXT.badRequest, 413);
  const msg = textOf(body.message, REPLY_MAX, true, FEEDBACK_TEXT.messageRequired, FEEDBACK_TEXT.messageTooLong);
  if (!msg.ok) return msg.response;

  const f = deps.fetch ?? globalThis.fetch;
  const now = deps.now?.() ?? new Date();
  const limit = await limited(env, email);
  if (limit) return limit;
  const ready = await reportIssue(id, env, f);
  if (!ready.ok) return ready.response;

  try {
    await postComment(env, f, ready.n, fromClientBody({ text: msg.text }));
  } catch (e) {
    return githubDown('reply', e);
  }
  // An answer to a question: the report is no longer waiting for her.
  let answered = false;
  if (ready.labels.includes(STATUS_LABELS.needsInfo)) {
    try {
      await removeLabel(env, f, ready.n, STATUS_LABELS.needsInfo);
      await addLabels(env, f, ready.n, [STATUS_LABELS.working]);
      answered = true;
    } catch (e) {
      logLine({ outcome: 'github_failed', call: 'reply-labels', error: (e as Error).message });
    }
  }
  await audit(env.DB, email, 'report-reply', `${id} #${ready.n} (${Array.from(msg.text).length} characters)${answered ? '; question answered' : ''}`, now);
  const status: StatusKey = answered ? 'working' : ready.status;
  return json({ ok: true, message: FEEDBACK_TEXT.replySent, status, statusText: STATUS_TEXT[status] });
}

// ---------------------------------------------------------------- GET /api/manage/changes

export async function handleChanges(env: FeedbackEnv, deps: FeedbackDeps): Promise<Response> {
  if (!githubOn(env)) return json({ ok: true, github: 'off', changes: [] });
  const f = deps.fetch ?? globalThis.fetch;
  let pulls: GhPull[];
  try {
    pulls = await listPulls(env, f, 'closed', 100);
  } catch (e) {
    logLine({ outcome: 'github_failed', call: 'changes', error: (e as Error).message });
    return fail('github_unavailable', FEEDBACK_TEXT.changesUnavailable, 502);
  }
  const merged = pulls
    .map((p) => ({ mergedAt: asString(p.merged_at), summary: forElisaOf(p.body), issues: linkedIssues(p.body, GITHUB_REPO) }))
    .filter((p): p is { mergedAt: string; summary: string; issues: number[] } => !!p.mergedAt && !!p.summary)
    .sort((a, b) => b.mergedAt.localeCompare(a.mergedAt))
    .slice(0, CHANGES_LIMIT);
  const wanted = [...new Set(merged.flatMap((m) => m.issues))];
  const byIssue = new Map<number, string>();
  if (wanted.length) {
    const urls = wanted.map((n) => `https://github.com/${GITHUB_REPO}/issues/${n}`);
    const rows = (await env.DB.prepare(`SELECT id, issue_url FROM reports WHERE issue_url IN (${urls.map(() => '?').join(', ')})`)
      .bind(...urls).all<ReportRef>()).results;
    for (const r of rows) {
      const n = issueNumberOf(r.issue_url);
      if (n) byIssue.set(n, r.id);
    }
  }
  return json({
    ok: true, github: 'ok',
    changes: merged.map((m) => ({
      mergedAt: m.mergedAt, summary: m.summary,
      reports: m.issues.filter((n) => byIssue.has(n)).map((n) => ({ id: byIssue.get(n)!, reference: `#${n}` })),
    })),
  });
}
