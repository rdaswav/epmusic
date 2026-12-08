import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BOARD_COLUMNS, boardColumn, messageCount, charCount, decisionChoices, FEEDBACK_PAGE_TEXT, fillText, isWaiting, NOTE_MAX_CHARS, noteProblem, previewLink, REPLY_MAX_CHARS, replyProblem,
  shownChanges, shownThread, threadLine, waitingBadge, waitingFrom,
} from '../../src/lib/manage-feedback-page';
import { auditLine, changeKey, FEEDBACK_CHANGE_TEXT } from '../../src/lib/manage-page';
import { AUDIT_ACTIONS } from '../../src/lib/admin-auth';
import { NOTE_MAX, REPLY_MAX } from '../../src/lib/manage-feedback';

// A-28: the pure helpers behind the feedback loop pages in /manage/ and the line on /report.
const manage = JSON.parse(readFileSync('content/pages/manage.json', 'utf8'));
const allowlist = JSON.parse(readFileSync('golden/allowlist.json', 'utf8')) as { entries: { text: string; reason: string }[] };

const flat = (o: unknown): string[] => (typeof o === 'string' ? [o] : Object.values(o as object).flatMap(flat));

describe('the waiting count', () => {
  it('says how many reports wait, and nothing when none do or the count is unknown', () => {
    expect(waitingBadge(1)).toBe('1 waiting for you');
    expect(waitingBadge(3)).toBe('3 waiting for you');
    expect(waitingBadge(0)).toBe('');
    expect(waitingBadge(null)).toBe('');
    expect(waitingBadge(undefined)).toBe('');
    expect(waitingBadge(-2)).toBe('');
    expect(waitingBadge(2.5)).toBe('');
    expect(waitingBadge('4')).toBe('');
  });

  it('reads only a whole number from the reports answer', () => {
    expect(waitingFrom({ waiting: 2 })).toBe(2);
    expect(waitingFrom({ waiting: 0 })).toBe(0);
    expect(waitingFrom({ waiting: null })).toBeNull();
    expect(waitingFrom({ waiting: -1 })).toBeNull();
    expect(waitingFrom({})).toBeNull();
    expect(waitingFrom(null)).toBeNull();
  });

  it('a report waits for her when it has a question or a change to look at', () => {
    expect(isWaiting('needs-info')).toBe(true);
    expect(isWaiting('ready')).toBe(true);
    for (const s of ['not-filed', 'received', 'working', 'approved', 'changes-requested', 'live', 'closed', undefined]) expect(isWaiting(s), String(s)).toBe(false);
  });
});

describe('the decision buttons', () => {
  it('offer both while a change is ready, and only the other one once she has chosen', () => {
    expect(decisionChoices('ready', true)).toEqual(['approve', 'changes']);
    expect(decisionChoices('approved', true)).toEqual(['changes']);
    expect(decisionChoices('changes-requested', true)).toEqual(['approve']);
  });
  it('offer nothing unless the API says she can decide', () => {
    expect(decisionChoices('ready', false)).toEqual([]);
    expect(decisionChoices('ready', undefined)).toEqual([]);
    expect(decisionChoices('working', false)).toEqual([]);
  });
});

describe('the preview link', () => {
  it('is an https address only', () => {
    expect(previewLink('https://fix-issue-12-epmusic.example.workers.dev/')).toBe('https://fix-issue-12-epmusic.example.workers.dev/');
    expect(previewLink('http://fix.example.workers.dev/')).toBeNull();
    expect(previewLink('javascript:alert(1)')).toBeNull();
    expect(previewLink('')).toBeNull();
    expect(previewLink(null)).toBeNull();
    expect(previewLink(12)).toBeNull();
  });
});

describe('notes and replies are checked before anything is sent', () => {
  it('a note is required and at most 2000 characters (counted as the API counts them)', () => {
    expect(noteProblem('')).toBe('empty');
    expect(noteProblem('   \n ')).toBe('empty');
    expect(noteProblem('The photo is too dark.')).toBeNull();
    expect(noteProblem('a'.repeat(NOTE_MAX_CHARS))).toBeNull();
    expect(noteProblem('a'.repeat(NOTE_MAX_CHARS + 1))).toBe('tooLong');
    // Code points, not UTF-16 units: 2000 emoji are fine.
    expect(noteProblem('🎭'.repeat(NOTE_MAX_CHARS))).toBeNull();
    expect(charCount('🎭🎭')).toBe(2);
  });
  it('a reply is required and at most 4000 characters', () => {
    expect(replyProblem('')).toBe('empty');
    expect(replyProblem('Thank you')).toBeNull();
    expect(replyProblem('a'.repeat(REPLY_MAX_CHARS))).toBeNull();
    expect(replyProblem('a'.repeat(REPLY_MAX_CHARS + 1))).toBe('tooLong');
  });
  it('the limits equal the API limits', () => {
    expect(NOTE_MAX_CHARS).toBe(NOTE_MAX);
    expect(REPLY_MAX_CHARS).toBe(REPLY_MAX);
  });
});

describe('the thread', () => {
  it('names who wrote each message and turns her button presses into a sentence', () => {
    expect(threadLine({ from: 'team', text: 'Which phone was it on?' })).toEqual({ who: 'From the team', decision: '', body: 'Which phone was it on?' });
    expect(threadLine({ from: 'you', text: 'My iPhone.' })).toEqual({ who: 'From you', decision: '', body: 'My iPhone.' });
    expect(threadLine({ from: 'you', text: '', decision: 'approve' })).toEqual({ who: 'From you', decision: 'You pressed Looks good.', body: '' });
    expect(threadLine({ from: 'you', text: 'Too dark.', decision: 'changes' }).decision).toBe('You pressed Needs more work.');
  });
  it('keeps only entries from the team or her that carry words or a decision', () => {
    const shown = shownThread([
      { from: 'team', at: '2026-11-30T01:00:00Z', text: 'Hello' },
      { from: 'robot', text: 'no' },
      { from: 'you', text: '' },
      { from: 'you', text: '', decision: 'approve' },
      { from: 'you', text: 'x', decision: 'maybe' },
      null,
      'text',
    ]);
    expect(shown.map((e) => [e.from, e.text, e.decision])).toEqual([['team', 'Hello', undefined], ['you', '', 'approve'], ['you', 'x', undefined]]);
    expect(shownThread(undefined)).toEqual([]);
    expect(shownThread({})).toEqual([]);
  });
});

describe("What's changed", () => {
  it('keeps changes with a summary, and names each report by its reference', () => {
    const body = {
      changes: [
        { mergedAt: '2026-11-29T01:00:00Z', summary: 'The cast photo now shows faces.', reports: [{ id: 'rpt_1', reference: '#12' }, { id: 'rpt_2', reference: '#14' }] },
        { mergedAt: '2026-11-28T01:00:00Z', summary: '   ', reports: [] },
        { mergedAt: 5, summary: 'Spacing is tighter.', reports: 'no' },
        null,
      ],
    };
    expect(shownChanges(body)).toEqual([
      { mergedAt: '2026-11-29T01:00:00Z', summary: 'The cast photo now shows faces.', references: ['#12', '#14'] },
      { mergedAt: '', summary: 'Spacing is tighter.', references: [] },
    ]);
    expect(shownChanges({ changes: 'x' })).toEqual([]);
    expect(shownChanges(null)).toEqual([]);
  });
  it('fills the placeholders in the wording', () => {
    expect(fillText(FEEDBACK_PAGE_TEXT.changesFor, { reference: '#12' })).toBe('For your report #12');
    expect(fillText(FEEDBACK_PAGE_TEXT.reportSignedIn, { email: 'elisa@example.com' })).toContain('elisa@example.com');
  });
});

describe('Recent changes labels for the feedback loop', () => {
  it('every audit action the API writes has a label, from manage.json or the code default, and none falls to "Another change"', () => {
    for (const action of AUDIT_ACTIONS) {
      const line = auditLine({ action, email: 'elisa@example.com', at: '2026-11-30T01:00:00Z' }, manage.changes);
      expect(line.what, action).toBeTruthy();
      expect(line.what, action).not.toBe(manage.changes.other);
    }
  });
  it('the four C-21 actions use the code defaults and unknown ones still fall back', () => {
    expect(auditLine({ action: 'report-decision' }, manage.changes).what).toBe('Said whether a change looks good');
    expect(auditLine({ action: 'report-reply' }, manage.changes).what).toBe('Wrote about a report');
    expect(auditLine({ action: 'status-email' }, manage.changes).what).toBe('Sent a report update by email');
    expect(auditLine({ action: 'github-webhook' }, manage.changes).what).toBe('Report progress updated');
    expect(auditLine({ action: 'something-new' }, manage.changes).what).toBe(manage.changes.other);
    // The editor's own entry wins when one is added later.
    expect(auditLine({ action: 'report-reply' }, { ...manage.changes, reportReply: 'Edited label' }).what).toBe('Edited label');
    expect(changeKey('report-reply')).toBe('reportReply');
  });
});

describe('the board', () => {
  it('puts every status in one column: what waits for her, received, being worked on, going live, done', () => {
    expect(BOARD_COLUMNS).toEqual(['waiting', 'received', 'working', 'approved', 'done']);
    expect(boardColumn('needs-info')).toBe('waiting');
    expect(boardColumn('ready')).toBe('waiting');
    expect(boardColumn('not-filed')).toBe('received');
    expect(boardColumn('received')).toBe('received');
    expect(boardColumn('working')).toBe('working');
    expect(boardColumn('changes-requested')).toBe('working');
    expect(boardColumn('approved')).toBe('approved');
    expect(boardColumn('live')).toBe('done');
    expect(boardColumn('closed')).toBe('done');
    expect(boardColumn('something-new')).toBe('received');
    expect(boardColumn(undefined)).toBe('received');
  });
  it('waiting is the same idea as the Home count', () => {
    for (const st of ['not-filed', 'received', 'working', 'needs-info', 'ready', 'approved', 'changes-requested', 'live', 'closed']) {
      expect(boardColumn(st) === 'waiting', st).toBe(isWaiting(st));
    }
  });
  it('counts messages in words', () => {
    expect(messageCount(0)).toBe('');
    expect(messageCount(1)).toBe('1 message');
    expect(messageCount(4)).toBe('4 messages');
  });
});

describe('new wording is logged for approval', () => {
  it('every string the pages add is in golden/allowlist.json as NEW WORDING NEEDING CLIENT APPROVAL', () => {
    const listed = new Map(allowlist.entries.map((e) => [e.text, e.reason]));
    for (const text of [...flat(FEEDBACK_PAGE_TEXT), ...Object.values(FEEDBACK_CHANGE_TEXT)]) {
      expect(listed.has(text), text).toBe(true);
      expect(listed.get(text), text).toMatch(/NEW WORDING NEEDING CLIENT APPROVAL|C-21|A-2\d|A-1\d/);
    }
  });
  it('is plain words: no jargon about the tracker, pull requests or code', () => {
    for (const text of flat(FEEDBACK_PAGE_TEXT)) expect(text, text).not.toMatch(/github|pull request|issue|branch|merge|deploy|commit|\bPR\b/i);
  });
});
