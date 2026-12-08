// C-22: the report assistant view inside /manage/ (src/components/ManageConsole.astro): pure helpers and the wording for the
// browser script (no DOM, no Cloudflare imports, so the unit tests can run them). The routes are in manage-assistant.ts and
// deliverables/H-manage-api.md; the server checks everything again.
//
// Wording: NEW WORDING NEEDING CLIENT APPROVAL (DECISIONS.md [C-22], golden/allowlist.json). It is the code default, not
// editable in the editor (no schema change). The assistant's own replies come from the model and are not site copy.
export const ASSISTANT_PAGE_TEXT = {
  tile: { title: 'Report assistant', text: 'Chat through a change you want, and send a clear report.' },
  nav: 'Report assistant',
  heading: 'Report assistant',
  intro: 'Tell me what you would like changed, or what went wrong. I will ask a few questions so the team has everything they need. I cannot change the website myself.',
  greeting: 'Hello! What would you like changed, or what went wrong?',
  you: 'You',
  assistant: 'Assistant',
  inputLabel: 'Your message',
  send: 'Send',
  thinking: 'Thinking…',
  makeReport: 'Make my report',
  startAgain: 'Start again',
  formHint: 'To add a picture, use the',
  formLink: 'report form',
  needMessage: 'Please tell me what you would like changed first.',
  checkHeading: 'Check your report',
  checkHelp: 'Change anything that is not right, then send it.',
  typeLabel: 'What kind of report is this?',
  typeChoose: 'Choose one',
  pageLabel: 'Which page is it about?',
  pageHelp: 'For example /musicals or /ourteam',
  messageLabel: 'What should change?',
  backToChat: 'Back to the chat',
  sendReport: 'Send report',
  sending: 'Sending…',
  typeRequired: 'Please choose what kind of report this is.',
  pageRequired: 'Please say which page it is about, starting with a /.',
  messageRequired: 'Please describe what should change.',
  messageTooLong: 'Your report is too long. Please keep it under 4000 characters.',
  sent: 'Thank you. Your report {reference} was sent. You can follow it in Support Tracker.',
  another: 'Write another report',
} as const;

export type AssistantPageText = typeof ASSISTANT_PAGE_TEXT;

export interface ChatTurn { role: 'user' | 'assistant'; content: string }
export interface ReportDraft { type: string; page: string; message: string }

/** The most the server accepts (manage-assistant.ts ASSISTANT_LIMITS): keep the page in step so she is told before the server says no. */
export const CHAT_LIMITS = { maxMessageChars: 4000, maxMessages: 24, reportChars: 4000 } as const;

/** True when the conversation has at least one message from her (a draft of nothing is pointless). */
export function hasUserMessage(turns: readonly ChatTurn[]): boolean {
  return turns.some((t) => t.role === 'user' && t.content.trim().length > 0);
}

/** Whether another message can be added: not empty, not too long, and the conversation is not at its limit. */
export function messageProblem(text: string, turns: readonly ChatTurn[]): 'empty' | 'long' | 'full' | null {
  const t = text.trim();
  if (!t) return 'empty';
  if (Array.from(t).length > CHAT_LIMITS.maxMessageChars) return 'long';
  if (turns.length + 2 > CHAT_LIMITS.maxMessages) return 'full';
  return null;
}

/** The first thing wrong with a draft before it is sent, as the key of the wording to show, or null. */
export function draftProblem(d: ReportDraft, types: readonly string[]): 'typeRequired' | 'pageRequired' | 'messageRequired' | 'messageTooLong' | null {
  if (!types.includes(d.type)) return 'typeRequired';
  const page = d.page.trim();
  if (!/^\/(?!\/)\S*$/.test(page) || page.length > 300) return 'pageRequired';
  const m = d.message.trim();
  if (!m) return 'messageRequired';
  if (Array.from(m).length > CHAT_LIMITS.reportChars) return 'messageTooLong';
  return null;
}

/** The viewport the report form sends, "WIDTHxHEIGHT", or '' when it is not usable. */
export function viewportOf(width: number, height: number): string {
  const w = Math.round(width);
  const h = Math.round(height);
  return Number.isFinite(w) && Number.isFinite(h) && w >= 10 && h >= 10 && w <= 99999 && h <= 99999 ? `${w}x${h}` : '';
}
