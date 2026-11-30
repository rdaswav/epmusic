// C-22: the report assistant view's pure helpers and its wording log (golden/allowlist.json).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ASSISTANT_PAGE_TEXT, CHAT_LIMITS, draftProblem, hasUserMessage, messageProblem, viewportOf } from '../../src/lib/manage-assistant-page';
import { ASSISTANT_LIMITS, ASSISTANT_TEXT } from '../../src/lib/manage-assistant';
import { FEEDBACK_CHANGE_TEXT } from '../../src/lib/manage-page';

const TYPES = ['design', 'wording', 'order', 'broken'];
const good = { type: 'design', page: '/ourteam', message: 'Move my photo down.' };

describe('draftProblem', () => {
  it('passes a complete draft and names the first thing missing otherwise', () => {
    expect(draftProblem(good, TYPES)).toBeNull();
    expect(draftProblem({ ...good, type: '' }, TYPES)).toBe('typeRequired');
    expect(draftProblem({ ...good, type: 'sales' }, TYPES)).toBe('typeRequired');
    for (const page of ['', 'ourteam', '//evil.test', '/a b', `/${'x'.repeat(300)}`]) expect(draftProblem({ ...good, page }, TYPES), page).toBe('pageRequired');
    expect(draftProblem({ ...good, message: '  ' }, TYPES)).toBe('messageRequired');
    expect(draftProblem({ ...good, message: 'x'.repeat(CHAT_LIMITS.reportChars + 1) }, TYPES)).toBe('messageTooLong');
  });
});

describe('messageProblem and hasUserMessage', () => {
  it('refuses empty, long and over-full conversations', () => {
    expect(messageProblem('  ', [])).toBe('empty');
    expect(messageProblem('x'.repeat(CHAT_LIMITS.maxMessageChars + 1), [])).toBe('long');
    expect(messageProblem('hello', [])).toBeNull();
    const full = Array.from({ length: CHAT_LIMITS.maxMessages - 1 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'x' }) as const);
    expect(messageProblem('hello', full)).toBe('full');
  });
  it('needs one message from her before a report can be made', () => {
    expect(hasUserMessage([])).toBe(false);
    expect(hasUserMessage([{ role: 'assistant', content: 'Hi' }])).toBe(false);
    expect(hasUserMessage([{ role: 'user', content: ' ' }])).toBe(false);
    expect(hasUserMessage([{ role: 'user', content: 'Move my photo' }])).toBe(true);
  });
  it('keeps the page limits in step with the server', () => {
    expect(CHAT_LIMITS.maxMessageChars).toBe(ASSISTANT_LIMITS.maxMessageChars);
    expect(CHAT_LIMITS.maxMessages).toBe(ASSISTANT_LIMITS.maxMessages);
  });
});

describe('viewportOf', () => {
  it('is the form format or empty', () => {
    expect(viewportOf(1406.4, 782)).toBe('1406x782');
    expect(viewportOf(0, 0)).toBe('');
    expect(viewportOf(Number.NaN, 700)).toBe('');
    expect(viewportOf(100000, 700)).toBe('');
  });
});

describe('new wording is logged for approval', () => {
  const allowlist = JSON.parse(readFileSync('golden/allowlist.json', 'utf8')) as { entries: { text: string; reason: string }[] };
  const flat = (o: unknown): string[] => (typeof o === 'string' ? [o] : Object.values(o as object).flatMap(flat));
  it('every string the assistant adds is in golden/allowlist.json as NEW WORDING NEEDING CLIENT APPROVAL', () => {
    const listed = new Map(allowlist.entries.map((e) => [e.text, e.reason]));
    for (const text of [...flat(ASSISTANT_PAGE_TEXT), ...Object.values(ASSISTANT_TEXT), FEEDBACK_CHANGE_TEXT.reportAssistant!]) {
      expect(listed.has(text), text).toBe(true);
      expect(listed.get(text), text).toMatch(/NEW WORDING NEEDING CLIENT APPROVAL/);
    }
  });
  it('is plain words: no jargon about the tracker, pull requests, code or the AI', () => {
    for (const text of flat(ASSISTANT_PAGE_TEXT)) expect(text, text).not.toMatch(/github|pull request|issue|branch|merge|deploy|commit|\bPR\b|\bAI\b|model|token/i);
  });
});
