// POST /api/github-webhook (C-21, deliverables/I-feedback-loop.md section 3 piece 2): GitHub tells the site when a
// report issue or its pull request moves on, and the site emails the reporter (status emails, feedback-email.ts).
//
//   1. POST only (405); GITHUB_WEBHOOK_SECRET and the DB binding set, else 503 (fail closed, nothing is read)
//   2. body at most 1 MiB (413), read as raw bytes
//   3. X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(secret, raw body), compared in constant time       -> else 401
//   4. X-GitHub-Event and X-GitHub-Delivery present and well formed                                     -> else 400
//   5. ping: 200. Not this repository: 202, nothing done. Not JSON: 400
//   6. issues (labeled, closed), pull_request (synchronize, closed and merged), issue_comment (created)
//      on report issues (label from-elisa) only; every other event or action: 202, nothing done
//   7. each side effect (a status email, a label change) is recorded in admin_audit with a detail that starts
//      "delivery <id> #<issue> ", and is skipped when that row exists: a redelivery never acts twice
// Any failure answers 500 (GitHub then shows the delivery as failed and the owner can redeliver it); what had
// already worked is not repeated. Responses never contain a secret, an address or a body.
//
// Who is emailed: only the reporter named in the issue's first line (report-handler.ts writes it from the signed-in
// session), and only while that address is in ADMIN_EMAILS. An anonymous report gets no email.
import { adminEmails, audit, type AdminEnv } from './admin-auth';
import type { D1Database } from './db';
import { EmailSendError, type EmailEnv } from './email';
import {
  forElisaOf, isClientComment, isFromClient, ISSUE_LABEL, latestPreview, linkedIssues, parseReportMeta, STATUS_LABELS,
} from './feedback';
import { sendStatusEmail, type StatusEmailKind } from './feedback-email';
import {
  addLabels, asNumber, asString, githubOk, githubOn, GITHUB_REPO, labelNames, removeLabel,
  type GhComment, type GhIssue, type GhPull, type GithubEnv,
} from './github';
import { siteOrigin, timingSafeEqual } from './links';

export interface WebhookEnv extends EmailEnv, GithubEnv {
  DB: D1Database;
  GITHUB_WEBHOOK_SECRET?: string;
  ADMIN_EMAILS?: string;
  SITE_URL?: string;
  OWNER_EMAIL?: string;
}
export interface WebhookDeps { fetch?: typeof fetch; now?: () => Date }

export const MAX_WEBHOOK_BYTES = 1024 * 1024;
/** A question email is not repeated for the same issue within this time (a comment and a label often come together). */
export const QUESTION_QUIET_MINUTES = 15;
const DELIVERY_RE = /^[A-Za-z0-9-]{1,64}$/;
const EVENT_RE = /^[a-z_]{1,64}$/;
const SIG_RE = /^sha256=([0-9a-f]{64})$/;

const enc = new TextEncoder();
const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
const log = (fields: Record<string, unknown>) => console.log(JSON.stringify({ src: 'github-webhook', ...fields }));

/** True when `header` is GitHub's sha256 signature of `raw` under `secret`. Constant time over the 32 bytes. */
export async function verifySignature(secret: string, raw: Uint8Array, header: string | null): Promise<boolean> {
  const m = header ? SIG_RE.exec(header.trim()) : null;
  if (!m || !secret) return false;
  const given = new Uint8Array(m[1]!.match(/../g)!.map((x) => parseInt(x, 16)));
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, raw as BufferSource));
  return timingSafeEqual(mac, given);
}

async function readBody(request: Request): Promise<Uint8Array | null> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_WEBHOOK_BYTES) return null;
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_WEBHOOK_BYTES) { await reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.byteLength; }
  return out;
}

// ---------------------------------------------------------------- one delivery

interface Ctx { env: WebhookEnv; f: typeof fetch; now: Date; delivery: string }
type Outcome = { issue: number; did: string };

const prefix = (c: Ctx, n: number) => `delivery ${c.delivery} #${n} `;

/** Whether this delivery already did its work for this issue (an audit row from an earlier attempt). */
async function doneBefore(c: Ctx, n: number): Promise<boolean> {
  const p = prefix(c, n);
  const r = await c.env.DB.prepare("SELECT 1 AS x FROM admin_audit WHERE action IN ('status-email', 'github-webhook') AND substr(detail, 1, ?) = ? LIMIT 1")
    .bind(p.length, p).first<{ x: number }>();
  return !!r;
}

/** A status email of this kind for this issue sent by any delivery (since `sinceIso` when given). */
async function sentBefore(c: Ctx, n: number, kind: StatusEmailKind, sinceIso?: string): Promise<boolean> {
  const r = await c.env.DB.prepare(
    `SELECT 1 AS x FROM admin_audit WHERE action = 'status-email' AND detail LIKE ?${sinceIso ? ' AND at > ?' : ''} LIMIT 1`,
  ).bind(`delivery % #${n} ${kind}`, ...(sinceIso ? [sinceIso] : [])).first<{ x: number }>();
  return !!r;
}

const isReportIssue = (i: GhIssue | null | undefined): i is GhIssue => !!i && !i.pull_request && labelNames(i.labels).includes(ISSUE_LABEL);

/** The "For Elisa:" text of the newest merged pull request that closes issue n (one GitHub call), or null. */
async function mergedSummary(c: Ctx, n: number): Promise<string | null> {
  if (!githubOn(c.env)) return null;
  try {
    const pulls = await githubOk<GhPull[]>(c.env, c.f, 'GET', '/pulls?state=closed&sort=updated&direction=desc&per_page=30');
    const pr = (Array.isArray(pulls) ? pulls : []).find((p) => asString(p.merged_at) && linkedIssues(p.body, GITHUB_REPO).includes(n));
    return pr ? forElisaOf(pr.body) : null;
  } catch (e) {
    log({ outcome: 'summary_lookup_failed', issue: n, error: (e as Error).message });
    return null;
  }
}

/** The newest preview address in the issue's client-visible comments (one GitHub call), or null. */
async function previewFor(c: Ctx, n: number): Promise<string | null> {
  if (!githubOn(c.env)) return null;
  try {
    const comments = await githubOk<GhComment[]>(c.env, c.f, 'GET', `/issues/${n}/comments?per_page=100`);
    return latestPreview(Array.isArray(comments) ? comments : [], c.env.SITE_URL);
  } catch (e) {
    log({ outcome: 'preview_lookup_failed', issue: n, error: (e as Error).message });
    return null;
  }
}

/** Emails the reporter of a report issue, once per delivery. Returns what happened (never throws for "nobody to tell"). */
async function statusEmail(c: Ctx, issue: GhIssue, kind: StatusEmailKind, extra: { summary?: string | null } = {}): Promise<Outcome> {
  const n = asNumber(issue.number)!;
  const skip = (why: string): Outcome => { log({ outcome: 'email_skipped', issue: n, kind, why }); return { issue: n, did: `skipped (${why})` }; };
  if (await doneBefore(c, n)) return { issue: n, did: 'already handled' };
  const meta = parseReportMeta(issue.body);
  if (!meta?.reporter) return skip('no reporter');
  if (!adminEmails(c.env as AdminEnv).has(meta.reporter)) return skip('reporter not in ADMIN_EMAILS');
  if (!(typeof c.env.RESEND_API_KEY === 'string' && c.env.RESEND_API_KEY.trim())) return skip('email not configured');
  let manageUrl: string;
  try { manageUrl = `${siteOrigin(c.env)}/manage/#reports`; } catch { return skip('SITE_URL not set'); }
  if (kind === 'live' && await sentBefore(c, n, 'live')) return skip('live email already sent');
  if (kind === 'question' && await sentBefore(c, n, 'question', new Date(c.now.getTime() - QUESTION_QUIET_MINUTES * 60_000).toISOString())) {
    return skip('question email sent a moment ago');
  }

  const row = await c.env.DB.prepare('SELECT message FROM reports WHERE id = ?').bind(meta.id).first<{ message: string }>().catch(() => null);
  const data = {
    reference: `#${n}`, manageUrl, excerpt: row?.message ?? null,
    previewUrl: kind === 'ready' ? await previewFor(c, n) : null,
    summary: kind === 'live' ? (extra.summary !== undefined ? extra.summary : await mergedSummary(c, n)) : null,
  };
  // Live: one key per issue, so the merge and the closing of the issue (two deliveries) give one email.
  const key = kind === 'live' ? `gh-status-live-${n}` : `gh-status-${c.delivery}-${n}-${kind}`;
  try {
    await sendStatusEmail(c.env, meta.reporter, kind, data, { idempotencyKey: key, fetch: c.f });
  } catch (e) {
    // 409: Resend already has this key with a slightly different email (the other delivery won the race): sent.
    if (!(kind === 'live' && e instanceof EmailSendError && e.status === 409)) throw e;
  }
  await audit(c.env.DB, meta.reporter, 'status-email', `${prefix(c, n)}${kind}`, c.now);
  return { issue: n, did: `emailed ${kind}` };
}

async function getIssue(c: Ctx, n: number): Promise<GhIssue | null> {
  const d = await githubOk<GhIssue>(c.env, c.f, 'GET', `/issues/${n}`, undefined, [404]);
  return d && asNumber(d.number) === n ? d : null;
}

// ---------------------------------------------------------------- events

async function onIssues(c: Ctx, p: Record<string, any>): Promise<Outcome[] | null> {
  const issue = p.issue as GhIssue | undefined;
  if (!isReportIssue(issue)) return null;
  if (p.action === 'labeled') {
    const label = asString(p.label?.name);
    const kind: StatusEmailKind | null = label === STATUS_LABELS.needsInfo ? 'question' : label === STATUS_LABELS.preview ? 'ready' : label === STATUS_LABELS.live ? 'live' : null;
    return kind ? [await statusEmail(c, issue, kind)] : null;
  }
  if (p.action === 'closed') {
    // Closed as done (a merged pull request with "Closes #n", or by hand): it is live. Closed as not planned: nothing.
    return asString(issue.state_reason) === 'completed' ? [await statusEmail(c, issue, 'live')] : null;
  }
  return null;
}

async function onPullRequest(c: Ctx, p: Record<string, any>): Promise<Outcome[] | null> {
  const pr = p.pull_request as GhPull | undefined;
  const pn = asNumber(pr?.number);
  if (!pr || !pn) return null;
  const linked = linkedIssues(pr.body, GITHUB_REPO);
  if (!linked.length || !githubOn(c.env)) return null;

  if (p.action === 'closed' && pr.merged === true) {
    // Live: email first (with this pull request's "For Elisa:" text), then the label, so the labeled event that
    // follows finds the email already sent.
    const out: Outcome[] = [];
    for (const n of linked) {
      const issue = await getIssue(c, n);
      if (!isReportIssue(issue)) continue;
      const sent = await statusEmail(c, issue, 'live', { summary: forElisaOf(pr.body) });
      if (!labelNames(issue.labels).includes(STATUS_LABELS.live)) await addLabels(c.env, c.f, n, [STATUS_LABELS.live]);
      out.push(sent);
    }
    return out;
  }

  if (p.action === 'synchronize' && pr.state === 'open') {
    // New commits after Elisa's decision: her decision was about the old version. The decision labels go, the change
    // is ready to look at again (the status:preview label emails her), and merge-approved.yml turns auto-merge off.
    const prLabels = labelNames(pr.labels);
    if (!prLabels.includes(STATUS_LABELS.approved) && !prLabels.includes(STATUS_LABELS.changesRequested)) return null;
    const out: Outcome[] = [];
    for (const n of linked) {
      if (await doneBefore(c, n)) { out.push({ issue: n, did: 'already handled' }); continue; }
      const issue = await getIssue(c, n);
      if (!isReportIssue(issue) || asString(issue.state) !== 'open') continue;
      for (const num of [pn, n]) {
        await removeLabel(c.env, c.f, num, STATUS_LABELS.approved);
        await removeLabel(c.env, c.f, num, STATUS_LABELS.changesRequested);
      }
      await addLabels(c.env, c.f, n, [STATUS_LABELS.preview]);
      const meta = parseReportMeta(issue.body);
      await audit(c.env.DB, meta?.reporter ?? 'github', 'github-webhook', `${prefix(c, n)}new commits on pull request #${pn}: decision cleared, ready to look at again`, c.now);
      out.push({ issue: n, did: 'decision cleared' });
    }
    return out;
  }
  return null;
}

async function onIssueComment(c: Ctx, p: Record<string, any>): Promise<Outcome[] | null> {
  if (p.action !== 'created') return null;
  const issue = p.issue as GhIssue | undefined;
  const comment = p.comment as GhComment | undefined;
  if (!isReportIssue(issue) || !comment) return null;
  // A new client-visible message while the report waits for her answer is a question; anything else is shown in the
  // admin area without an email (I-feedback-loop: email only when it asks her something).
  if (!isClientComment(comment) || isFromClient(comment)) return null;
  if (asString(issue.state) !== 'open' || !labelNames(issue.labels).includes(STATUS_LABELS.needsInfo)) return null;
  return [await statusEmail(c, issue, 'question')];
}

// ---------------------------------------------------------------- handler

export async function handleGithubWebhook(request: Request, env: WebhookEnv, deps: WebhookDeps = {}): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response('Method not allowed', { status: 405, headers: { allow: 'POST', 'content-type': 'text/plain; charset=utf-8', 'x-robots-tag': 'noindex' } });
  }
  const secret = typeof env.GITHUB_WEBHOOK_SECRET === 'string' ? env.GITHUB_WEBHOOK_SECRET.trim() : '';
  if (!secret || !env.DB) {
    log({ outcome: 'config_error', missing: [...(secret ? [] : ['GITHUB_WEBHOOK_SECRET']), ...(env.DB ? [] : ['DB binding'])] });
    return reply(503, { ok: false, error: 'not_configured' });
  }
  const raw = await readBody(request);
  if (!raw) return reply(413, { ok: false, error: 'too_large' });
  if (!(await verifySignature(secret, raw, request.headers.get('x-hub-signature-256')))) {
    log({ outcome: 'bad_signature' });
    return reply(401, { ok: false, error: 'bad_signature' });
  }
  const event = request.headers.get('x-github-event') ?? '';
  const delivery = request.headers.get('x-github-delivery') ?? '';
  if (!EVENT_RE.test(event) || !DELIVERY_RE.test(delivery)) return reply(400, { ok: false, error: 'bad_headers' });
  if (event === 'ping') return reply(200, { ok: true, event });

  let payload: Record<string, any>;
  try {
    const v = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)) as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object');
    payload = v as Record<string, any>;
  } catch {
    return reply(400, { ok: false, error: 'bad_json' });
  }
  if (asString(payload.repository?.full_name).toLowerCase() !== GITHUB_REPO) {
    log({ outcome: 'ignored', event, why: 'other repository' });
    return reply(202, { ok: true, ignored: true });
  }

  const c: Ctx = { env, f: deps.fetch ?? globalThis.fetch, now: deps.now?.() ?? new Date(), delivery };
  try {
    const handled = event === 'issues' ? await onIssues(c, payload)
      : event === 'pull_request' ? await onPullRequest(c, payload)
        : event === 'issue_comment' ? await onIssueComment(c, payload)
          : null;
    if (!handled) return reply(202, { ok: true, ignored: true });
    log({ outcome: 'handled', event, action: asString(payload.action), results: handled });
    return reply(200, { ok: true, results: handled });
  } catch (e) {
    log({ outcome: 'error', event, action: asString(payload.action), error: (e as Error).message });
    return reply(500, { ok: false, error: 'failed' });
  }
}
