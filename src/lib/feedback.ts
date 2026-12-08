// The feedback loop's shared rules (C-21, deliverables/I-feedback-loop.md section 3): the report metadata in an
// issue body, status labels and their plain-language meaning, which comments Elisa may see, the comments the site
// writes for her, the "For Elisa:" section of a pull request and the preview link. Pure: no network, no D1.
//
// Wording here is NEW WORDING NEEDING CLIENT APPROVAL (DECISIONS.md [C-21], golden/allowlist.json). It is the
// code default; the pages show the `statusText` / `message` the API returns, so a change happens in one place.

export const CLIENT_MARKER = '<!-- client -->';
export const FROM_CLIENT_MARKER = '<!-- from-client -->';
/** Only comments by these repository roles are ever shown to Elisa (GitHub's author_association). */
export const TRUSTED_ASSOCIATIONS: readonly string[] = ['OWNER', 'MEMBER', 'COLLABORATOR'];
export const ISSUE_LABEL = 'from-elisa';

export const STATUS_LABELS = {
  received: 'status:received',
  working: 'status:working',
  needsInfo: 'status:needs-info',
  preview: 'status:preview',
  approved: 'status:approved',
  changesRequested: 'status:changes-requested',
  live: 'status:live',
} as const;

export type StatusKey = 'not-filed' | 'received' | 'working' | 'needs-info' | 'ready' | 'approved' | 'changes-requested' | 'live' | 'closed';

/** Plain-language status for each key. NEW WORDING NEEDING CLIENT APPROVAL. */
export const STATUS_TEXT: Record<StatusKey, string> = {
  'not-filed': 'Received. The owner has it by email.',
  received: 'Received. We will look at it soon.',
  working: 'We are working on it.',
  'needs-info': 'We have a question for you.',
  ready: 'Ready for you to look at.',
  approved: 'You said it looks good. It will go live soon.',
  'changes-requested': 'You asked for more work. We are on it.',
  live: 'Done. It is live on the website.',
  closed: 'Closed.',
};

/** Statuses that wait for Elisa (the Home count). */
export const WAITING: readonly StatusKey[] = ['needs-info', 'ready'];
/** Statuses in which Looks good / Needs more work make sense: a change has been offered and is not live yet. */
export const DECIDABLE: readonly StatusKey[] = ['ready', 'approved', 'changes-requested'];

/**
 * The team's short title for a report (two or three words, set when the report is triaged, e.g. "Edit sample tracks"),
 * or null while the issue still has the automatic title the report form gives it ("[design] " plus the first words of
 * the message). The board shows it on the ticket; without one the ticket shows a line of the message instead.
 */
export function shortTitleOf(title: unknown): string | null {
  if (typeof title !== 'string') return null;
  const t = title.replace(/\s+/g, ' ').trim();
  if (!t || /^\[(design|wording|order|broken)\]/i.test(t)) return null;
  return Array.from(t).slice(0, 60).join('');
}

/** The status of an issue from its labels and state. Live first, then closed, then the furthest step reached. */
export function statusOf(labels: string[], state: string): StatusKey {
  const has = (l: string) => labels.includes(l);
  if (has(STATUS_LABELS.live)) return 'live';
  if (state === 'closed') return 'closed';
  if (has(STATUS_LABELS.approved)) return 'approved';
  if (has(STATUS_LABELS.changesRequested)) return 'changes-requested';
  if (has(STATUS_LABELS.preview)) return 'ready';
  if (has(STATUS_LABELS.needsInfo)) return 'needs-info';
  if (has(STATUS_LABELS.working)) return 'working';
  return 'received';
}

// ---------------------------------------------------------------- report metadata in the issue body

const META_RE = /^<!-- epmusic-report (\{[^\n]{1,600}?\}) -->/;
const REPORT_ID_RE = /^rpt_[A-Za-z0-9-]{1,80}$/;
const META_EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/;

/**
 * The first line of every report issue: an HTML comment GitHub does not show, holding the report id and the
 * signed-in reporter's address (or null). Only the very start of the body counts, so text typed into a report
 * (which comes later, inside a code fence) can never pose as metadata.
 */
export function reportMeta(id: string, reporter: string | null): string {
  return `<!-- epmusic-report ${JSON.stringify({ id, reporter })} -->`;
}

export function parseReportMeta(body: unknown): { id: string; reporter: string | null } | null {
  if (typeof body !== 'string') return null;
  const m = META_RE.exec(body);
  if (!m) return null;
  try {
    const v = JSON.parse(m[1]!) as { id?: unknown; reporter?: unknown };
    if (typeof v.id !== 'string' || !REPORT_ID_RE.test(v.id)) return null;
    const r = typeof v.reporter === 'string' && v.reporter.length <= 254 && META_EMAIL_RE.test(v.reporter) ? v.reporter.toLowerCase() : null;
    return { id: v.id, reporter: r };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- comments

export interface CommentLike { body?: unknown; author_association?: unknown; created_at?: unknown; id?: unknown }

const trusted = (c: CommentLike) => typeof c.author_association === 'string' && TRUSTED_ASSOCIATIONS.includes(c.author_association);
const bodyOf = (c: CommentLike) => (typeof c.body === 'string' ? c.body.replace(/\r\n?/g, '\n') : '');

/** A comment written for Elisa: starts with the client marker AND written by an owner, member or collaborator. */
export const isClientComment = (c: CommentLike): boolean => trusted(c) && bodyOf(c).trimStart().startsWith(CLIENT_MARKER);
/** A comment the site posted for Elisa (her reply or decision); also only from a trusted author (the token's owner). */
export const isFromClient = (c: CommentLike): boolean => trusted(c) && bodyOf(c).trimStart().startsWith(FROM_CLIENT_MARKER);

export const THREAD_TEXT_MAX = 4000;
const stripComments = (s: string) => s.replace(/<!--[\s\S]*?-->/g, '');
const clip = (s: string, max: number) => Array.from(s).slice(0, max).join('');
/** Elisa is never sent to GitHub: any GitHub address in text written for her is dropped. */
export const withoutGithubLinks = (s: string) =>
  s.replace(/<?\bhttps?:\/\/(?:[\w-]+\.)*(?:github\.com|githubusercontent\.com|github\.io)\b[^\s<>)\]]*>?/gi, '').replace(/[ \t]{2,}/g, ' ');

/** Fenced block with a fence longer than any backtick or tilde run in the text (so the text cannot close it). */
function fence(s: string): string {
  const longest = Math.max(2, ...(s.match(/[`~]{3,}/g) ?? []).map((r) => r.length));
  const f = '`'.repeat(longest + 1);
  return `${f}text\n${s}\n${f}`;
}
const FENCE_RE = /^(`{3,})text\n([\s\S]*)\n\1\s*$/;

export type Decision = 'approve' | 'changes';
/** The heading of a decision in the thread. NEW WORDING NEEDING CLIENT APPROVAL (the button names from I-feedback-loop). */
export const DECISION_TEXT: Record<Decision, string> = { approve: 'Looks good', changes: 'Needs more work' };

/**
 * The comment the site posts for Elisa: the from-client marker, then (for a decision) a machine-readable marker and
 * the decision's name, then her words in a code fence, so nothing she types can mention anyone, add a link or
 * pose as a marker.
 */
export function fromClientBody(o: { decision?: Decision; text: string }): string {
  const lines = [FROM_CLIENT_MARKER];
  if (o.decision) lines.push(`<!-- epmusic-decision ${o.decision} -->`, `**${DECISION_TEXT[o.decision]}**`);
  if (o.text) lines.push('', fence(o.text));
  return lines.join('\n');
}

export interface ThreadEntry { from: 'team' | 'you'; at: string; text: string; decision?: Decision }

/** Turns one shown comment into a thread entry (null for any other comment). */
export function threadEntry(c: CommentLike): ThreadEntry | null {
  const at = typeof c.created_at === 'string' ? c.created_at : '';
  if (isFromClient(c)) {
    // Only the header (marker, decision marker, decision name) is ours; her words in the fence are kept exactly.
    let rest = bodyOf(c).trimStart().slice(FROM_CLIENT_MARKER.length).trimStart();
    const dm = /^<!-- epmusic-decision (approve|changes) -->\s*/.exec(rest);
    const d = dm?.[1] as Decision | undefined;
    if (dm) rest = rest.slice(dm[0].length).replace(/^\*\*[^*\n]+\*\*\s*/, '');
    const m = FENCE_RE.exec(rest.trim());
    const text = clip((m ? m[2]! : stripComments(rest)).trim(), THREAD_TEXT_MAX);
    return d ? { from: 'you', at, text, decision: d } : { from: 'you', at, text };
  }
  if (isClientComment(c)) {
    return { from: 'team', at, text: clip(withoutGithubLinks(stripComments(bodyOf(c))).trim(), THREAD_TEXT_MAX) };
  }
  return null;
}

/** Elisa's view of a conversation: client-visible and from-client comments only, oldest first. */
export function threadOf(comments: CommentLike[]): ThreadEntry[] {
  return comments.map(threadEntry).filter((e): e is ThreadEntry => !!e && (!!e.text || !!e.decision))
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

// ---------------------------------------------------------------- pull requests

const FOR_ELISA_RE = /^\s*(?:#{1,6}\s*)?(?:\*\*)?\s*For Elisa\s*:?\s*(?:\*\*)?\s*:?\s*(.*)$/i;
const SECTION_END_RE = /^\s*(?:#{1,6}\s|\*\*[^*\n]+:\*\*|(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#\d+)/i;
export const FOR_ELISA_MAX = 1200;

/** The "For Elisa:" section of a pull request body, as plain text (HTML comments removed), or null when empty. */
export function forElisaOf(body: unknown): string | null {
  if (typeof body !== 'string') return null;
  const lines = stripComments(body.replace(/\r\n?/g, '\n')).split('\n');
  const start = lines.findIndex((l) => FOR_ELISA_RE.test(l));
  if (start < 0) return null;
  const out = [FOR_ELISA_RE.exec(lines[start]!)![1]!];
  for (const l of lines.slice(start + 1)) {
    if (SECTION_END_RE.test(l)) break;
    out.push(l);
  }
  const text = withoutGithubLinks(out.join('\n')).replace(/\n{3,}/g, '\n\n').trim();
  return text ? clip(text, FOR_ELISA_MAX) : null;
}

/** Issue numbers a pull request closes in this repository ("Closes #12", "fixes rdaswav/epmusic#12"). */
export function linkedIssues(body: unknown, repo: string): number[] {
  if (typeof body !== 'string') return [];
  const out = new Set<number>();
  const re = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+([\w.-]+\/[\w.-]+)?#(\d{1,9})\b/gi;
  for (const m of body.matchAll(re)) {
    if (m[1] && m[1].toLowerCase() !== repo.toLowerCase()) continue;
    out.add(Number(m[2]));
  }
  return [...out];
}

// ---------------------------------------------------------------- preview links

/**
 * A preview address Elisa may be sent to: https, on a Cloudflare workers.dev host (Workers Builds previews) or on
 * the site's own host. Never GitHub or anywhere else.
 */
export function isPreviewUrl(u: string, siteUrl?: string): boolean {
  let url: URL;
  try { url = new URL(u); } catch { return false; }
  if (url.protocol !== 'https:' || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  if (host.endsWith('.workers.dev')) return true;
  try { return !!siteUrl && host === new URL(siteUrl).hostname.toLowerCase(); } catch { return false; }
}

/** The first allowed preview address in a text, or null. */
export function previewLinkIn(text: string, siteUrl?: string): string | null {
  for (const m of text.matchAll(/https:\/\/[^\s<>()"'`\]]+/g)) {
    const u = m[0].replace(/[.,;:!?]+$/, '');
    if (isPreviewUrl(u, siteUrl)) return u;
  }
  return null;
}

/** The newest preview address in the client-visible comments (newest first), or null. */
export function latestPreview(comments: CommentLike[], siteUrl?: string): string | null {
  const shown = comments.filter(isClientComment).sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
  for (const c of shown) {
    const u = previewLinkIn(bodyOf(c), siteUrl);
    if (u) return u;
  }
  return null;
}
