// Status emails of the feedback loop (C-21, deliverables/I-feedback-loop.md section 1): "we have it", "a question",
// "ready to look at" and "it is live". They go only to the signed-in reporter recorded on the report (an address
// in ADMIN_EMAILS), through the same Resend path as every other email (sendEmail in email.ts). They are written as
// from Claude, the AI assistant, never as from a person, and they only ever link to the site (the admin area and a
// preview address), never to GitHub.
//
// Wording: NEW WORDING NEEDING CLIENT APPROVAL (DECISIONS.md [C-21], golden/allowlist.json). Code defaults only.
import { fill, renderBlocks, sendEmail, DEFAULT_FROM, type Block, type EmailEnv, type Rendered } from './email';

export type StatusEmailKind = 'received' | 'question' | 'ready' | 'live';

export const FEEDBACK_EMAIL_TEXT = {
  fromName: 'Claude, the EPmusic website assistant (AI)',
  intro: 'Hello, this is Claude, the AI assistant that helps look after the EPmusic website. I wrote and sent this email automatically.',
  receivedSubject: 'Your report {reference} has arrived',
  receivedBody: 'Your report has arrived. Its reference is {reference}. You can follow it under Support Tracker in the admin area.',
  questionSubject: 'A question about your report {reference}',
  questionBody: 'I have a question about your report {reference}. Please open it under Support Tracker in the admin area and answer in the reply box there.',
  readySubject: 'Ready to look at: your report {reference}',
  readyBody: 'The change for your report {reference} is ready to look at. Open the preview to see it, then press Looks good or Needs more work under Support Tracker in the admin area.',
  liveSubject: 'It is live: your report {reference}',
  liveBody: 'The change for your report {reference} is now live on the website. It can take a few minutes to appear.',
  whatChanged: 'What changed:',
  yourReport: 'Your report said:',
  previewLabel: 'Look at the change',
  manageLabel: 'Open Support Tracker in the admin area',
  footer: 'To answer, please use the reply box under Support Tracker in the admin area.',
} as const;

export interface StatusEmailData {
  /** "#12": the issue number, or the report id when the report was not filed. */
  reference: string;
  /** https://<site>/manage/#reports */
  manageUrl: string;
  previewUrl?: string | null;
  /** The pull request's "For Elisa:" section (live emails). */
  summary?: string | null;
  /** The start of her report, so she knows which one it is. */
  excerpt?: string | null;
}

const EXCERPT_MAX = 160;
const clip = (s: string, max: number) => {
  const a = Array.from(s.replace(/\s+/g, ' ').trim());
  return a.length > max ? `${a.slice(0, max).join('').trimEnd()}...` : a.join('');
};

export function renderStatusEmail(kind: StatusEmailKind, d: StatusEmailData): Rendered {
  const T = FEEDBACK_EMAIL_TEXT;
  const v = { reference: d.reference };
  const subject = fill(T[`${kind}Subject`], v);
  const blocks: Block[] = [{ t: 'p', text: T.intro }, { t: 'p', text: fill(T[`${kind}Body`], v) }];
  if (d.excerpt) blocks.push({ t: 'p', text: `${T.yourReport} "${clip(d.excerpt, EXCERPT_MAX)}"` });
  if (kind === 'live' && d.summary) blocks.push({ t: 'p', text: T.whatChanged }, { t: 'p', text: d.summary });
  const links = [];
  if (kind === 'ready' && d.previewUrl) links.push({ label: T.previewLabel, url: d.previewUrl });
  links.push({ label: T.manageLabel, url: d.manageUrl });
  blocks.push({ t: 'links', items: links }, { t: 'p', text: T.footer });
  return { subject, ...renderBlocks(blocks) };
}

/** The sending address of EMAIL_FROM (or the default) under Claude's name, so the email never reads as from a person. */
export function feedbackFrom(env: Pick<EmailEnv, 'EMAIL_FROM'>): string {
  const raw = typeof env.EMAIL_FROM === 'string' && env.EMAIL_FROM.trim() ? env.EMAIL_FROM.trim() : DEFAULT_FROM;
  const addr = /<([^<>\s]+@[^<>\s]+)>/.exec(raw)?.[1] ?? (/^[^\s<>"]+@[^\s<>"]+$/.test(raw) ? raw : /<([^<>]+)>/.exec(DEFAULT_FROM)![1]!);
  return `"${FEEDBACK_EMAIL_TEXT.fromName.replace(/["\\]/g, '')}" <${addr}>`;
}

/** Sends one status email. Throws (EmailConfigError / EmailSendError) like sendEmail, so the caller decides. */
export async function sendStatusEmail(
  env: EmailEnv & { OWNER_EMAIL?: string }, to: string, kind: StatusEmailKind, d: StatusEmailData,
  opts: { idempotencyKey: string; fetch?: typeof fetch },
): Promise<void> {
  const mail = renderStatusEmail(kind, d);
  const replyTo = typeof env.OWNER_EMAIL === 'string' && env.OWNER_EMAIL.trim() ? env.OWNER_EMAIL.trim() : undefined;
  await sendEmail({ ...env, EMAIL_FROM: feedbackFrom(env) }, { to, ...mail, replyTo }, opts);
}

