// A-28: the feedback loop pages inside /manage/ (deliverables/I-feedback-loop.md section 3 piece 5): pure helpers and
// the wording for the browser script (no DOM, no Cloudflare imports, so the unit tests can run them). The routes and
// their answers are in deliverables/H-manage-api.md "Feedback loop (C-21)"; the server still checks everything.
//
// Wording: NEW WORDING NEEDING CLIENT APPROVAL (DECISIONS.md [A-28], golden/allowlist.json). It is the code default,
// not editable in the editor yet (no schema change). The status words themselves (statusText) and every error message
// come from the API exactly as the server sent them; the lines below are only what the page adds around them.
import { isSafeHttpUrl } from './manage-page';

export const FEEDBACK_PAGE_TEXT = {
  waitingOne: '1 waiting for you',
  waitingMany: '{count} waiting for you',
  // The sign-in step: signed-out reports get no emails (DECISIONS.md [C-21]).
  signInNote: 'Sign in so your reports can be answered here, and so we have your email address to tell you when something is ready.',
  // One report.
  status: 'Status',
  reference: 'Reference',
  changed: 'What we changed',
  lookAtChange: 'Look at the change',
  newTab: '(opens in a new tab)',
  looksGood: 'Looks good',
  needsMoreWork: 'Needs more work',
  noteLabel: 'What needs more work?',
  noteHelp: 'Tell us what is not right yet. We will look at it again.',
  noteRequired: 'Please say what needs more work.',
  noteTooLong: 'Your note is too long. Please keep it under 2000 characters.',
  sendNote: 'Send note',
  sending: 'Sending…',
  cancel: 'Cancel',
  showMessages: 'Show messages',
  hideMessages: 'Hide messages',
  noMessages: 'No messages yet.',
  fromTeam: 'From the team',
  fromYou: 'From you',
  youPressed: 'You pressed {decision}.',
  replyLabel: 'Write to us',
  replyHelp: 'We read every message.',
  replyRequired: 'Please write a message.',
  replyTooLong: 'Your message is too long. Please keep it under 4000 characters.',
  sendReply: 'Send message',
  // The list.
  progressUnavailable: 'The latest progress is not available right now, so a status may be out of date. Please check again later.',
  retry: 'Try again',
  // The board (#reports): one column per stage, a ticket per report; a ticket opens the full report in a dialog.
  // "What's changed" lives in the Done column: a change answering a report on the board dates its ticket; any other
  // change gets a ticket of its own.
  board: {
    label: 'Reports by stage',
    columns: {
      waiting: 'Waiting for you',
      received: 'Received',
      working: 'Being worked on',
      approved: 'Going live soon',
      done: 'Done',
    },
    empty: 'Nothing here.',
    messagesOne: '1 message',
    messagesMany: '{count} messages',
    change: 'Website change',
    close: 'Close',
  },
  changesFor: 'For your report {reference}',
  changesDate: 'Changed on',
  // The /report page, shown while signed in or out (src/components/ReportForm.astro).
  reportSignedIn: 'You are signed in as {email}. We will email you about this report when something is ready.',
  reportSignedOut: 'You are not signed in, so we cannot email you updates about this report.',
  reportSignInLink: 'Sign in first to get updates',
} as const;

export type FeedbackPageText = typeof FEEDBACK_PAGE_TEXT;

/** The API's limits (deliverables/H-manage-api.md); a unit test keeps them equal to src/lib/manage-feedback.ts. */
export const NOTE_MAX_CHARS = 2000;
export const REPLY_MAX_CHARS = 4000;

const fill = (text: string, vars: Record<string, string | number>) =>
  Object.entries(vars).reduce((acc, [k, v]) => acc.split(`{${k}}`).join(String(v)), text);

/** "1 waiting for you" / "3 waiting for you"; '' when nothing is waiting or the count is not known (null, NaN, below 1). */
export function waitingBadge(count: unknown, text: Pick<FeedbackPageText, 'waitingOne' | 'waitingMany'> = FEEDBACK_PAGE_TEXT): string {
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1) return '';
  return count === 1 ? text.waitingOne : fill(text.waitingMany, { count });
}

/** The waiting count in a reports answer: only a whole number counts (the API sends null unless GitHub answered). */
export function waitingFrom(body: unknown): number | null {
  const w = (body as { waiting?: unknown } | null | undefined)?.waiting;
  return typeof w === 'number' && Number.isInteger(w) && w >= 0 ? w : null;
}

/** True when a report with this status waits for Elisa (a question, or a change to look at). */
export function isWaiting(status: unknown): boolean {
  return status === 'needs-info' || status === 'ready';
}

/** Which decision buttons to offer: both while a change is ready; only the other one once she has chosen; none otherwise. */
export function decisionChoices(status: unknown, canDecide: unknown): Array<'approve' | 'changes'> {
  if (canDecide !== true) return [];
  if (status === 'approved') return ['changes'];
  if (status === 'changes-requested') return ['approve'];
  return ['approve', 'changes'];
}

/** The preview link: https only (the API only ever sends https addresses on *.workers.dev or the site itself). */
export function previewLink(url: unknown): string | null {
  return isSafeHttpUrl(url) && url.startsWith('https://') ? url : null;
}

/** Number of characters as the API counts them (code points). */
export const charCount = (s: string) => Array.from(s).length;

export type TextProblem = 'empty' | 'tooLong' | null;
/** A note for "Needs more work": required, at most 2000 characters. Checked before anything is sent. */
export function noteProblem(note: string): TextProblem {
  const s = note.trim();
  if (!s) return 'empty';
  return charCount(s) > NOTE_MAX_CHARS ? 'tooLong' : null;
}
/** A reply: required, at most 4000 characters. */
export function replyProblem(message: string): TextProblem {
  const s = message.trim();
  if (!s) return 'empty';
  return charCount(s) > REPLY_MAX_CHARS ? 'tooLong' : null;
}

export interface ThreadEntryView { from: 'team' | 'you'; at?: string; text: string; decision?: string }

/** One line of the thread: who, the decision sentence (for her own button presses) and her or the team's words. */
export function threadLine(
  entry: { from?: unknown; text?: unknown; decision?: unknown },
  text: Pick<FeedbackPageText, 'fromTeam' | 'fromYou' | 'youPressed' | 'looksGood' | 'needsMoreWork'> = FEEDBACK_PAGE_TEXT,
): { who: string; decision: string; body: string } {
  const mine = entry.from === 'you';
  const name = entry.decision === 'approve' ? text.looksGood : entry.decision === 'changes' ? text.needsMoreWork : '';
  return {
    who: mine ? text.fromYou : text.fromTeam,
    decision: name ? fill(text.youPressed, { decision: name }) : '',
    body: typeof entry.text === 'string' ? entry.text : '',
  };
}

/** The thread entries worth showing: objects from 'team' or 'you' that carry words or a decision. */
export function shownThread(thread: unknown): ThreadEntryView[] {
  if (!Array.isArray(thread)) return [];
  const out: ThreadEntryView[] = [];
  for (const e of thread) {
    if (!e || typeof e !== 'object') continue;
    const o = e as Record<string, unknown>;
    if (o.from !== 'team' && o.from !== 'you') continue;
    const text = typeof o.text === 'string' ? o.text : '';
    const decision = o.decision === 'approve' || o.decision === 'changes' ? o.decision : undefined;
    if (!text && !decision) continue;
    out.push({ from: o.from, at: typeof o.at === 'string' ? o.at : undefined, text, decision });
  }
  return out;
}

/** The page's answer for "What's changed": whole entries only; reports named by their reference. */
export interface ChangeView { mergedAt: string; summary: string; references: string[] }
export function shownChanges(body: unknown): ChangeView[] {
  const list = (body as { changes?: unknown } | null | undefined)?.changes;
  if (!Array.isArray(list)) return [];
  const out: ChangeView[] = [];
  for (const c of list) {
    if (!c || typeof c !== 'object') continue;
    const o = c as Record<string, unknown>;
    if (typeof o.summary !== 'string' || !o.summary.trim()) continue;
    const references = Array.isArray(o.reports)
      ? (o.reports as unknown[]).map((r) => (r as { reference?: unknown })?.reference).filter((r): r is string => typeof r === 'string' && r !== '')
      : [];
    out.push({ mergedAt: typeof o.mergedAt === 'string' ? o.mergedAt : '', summary: o.summary, references });
  }
  return out;
}

/** Fills {name} placeholders in the page wording. */
export const fillText = fill;

/** The board's columns, in the order shown: what waits for her first, then the way a report travels. */
export const BOARD_COLUMNS = ['waiting', 'received', 'working', 'approved', 'done'] as const;
export type BoardColumn = (typeof BOARD_COLUMNS)[number];

/** The column a report sits in, from its status (the API's keys, src/lib/feedback.ts). Unknown statuses count as received. */
export function boardColumn(status: unknown): BoardColumn {
  switch (status) {
    case 'needs-info':
    case 'ready':
      return 'waiting';
    case 'working':
    case 'changes-requested':
      return 'working';
    case 'approved':
      return 'approved';
    case 'live':
    case 'closed':
      return 'done';
    default:
      return 'received';
  }
}

/** "1 message" / "3 messages"; '' for none. */
export function messageCount(count: number, text: Pick<FeedbackPageText['board'], 'messagesOne' | 'messagesMany'> = FEEDBACK_PAGE_TEXT.board): string {
  if (!Number.isInteger(count) || count < 1) return '';
  return count === 1 ? text.messagesOne : fill(text.messagesMany, { count });
}
