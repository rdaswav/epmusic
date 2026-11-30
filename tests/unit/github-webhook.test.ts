// C-21: POST /api/github-webhook. Signature (X-Hub-Signature-256), one delivery handled once, the status emails to
// the signed-in reporter (from Claude, never to anyone outside ADMIN_EMAILS), and the label changes on merge and on
// new commits. GitHub and Resend are mocked; D1 is Miniflare's.
import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import type { D1Database } from '../../src/lib/db';
import { CLIENT_MARKER, reportMeta } from '../../src/lib/feedback';
import { handleGithubWebhook, MAX_WEBHOOK_BYTES, verifySignature, type WebhookEnv } from '../../src/lib/github-webhook';
import { resetDb } from './helpers/d1';
import { fakeGithub } from './helpers/fake-github';

const SECRET = 'webhook-secret-for-tests-0123456789';
const RESEND = 'https://api.resend.com/emails';
const SITE = 'https://shop.example.test';
const ELISA = 'elisa@example.test';
const OWNER = 'owner@example.test';
const NOW = new Date('2026-11-30T10:00:00.000Z');

let db: D1Database;
let dispose: () => Promise<void>;
beforeAll(async () => {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({ persist: false });
  db = proxy.env.DB;
  dispose = proxy.dispose;
}, 60000);
afterAll(async () => { await dispose?.(); });

let gh: ReturnType<typeof fakeGithub>;
let mails: { to: string[]; from: string; subject: string; text: string; html: string; reply_to?: string; key: string }[];
let resend: 'ok' | 'fail' | 'conflict';
let f: typeof fetch;
beforeEach(async () => {
  await resetDb(db);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  gh = fakeGithub();
  mails = [];
  resend = 'ok';
  f = gh.wrap((async (url: unknown, init: RequestInit = {}) => {
    if (String(url) !== RESEND) throw new Error(`unexpected fetch ${String(url)}`);
    if (resend === 'fail') return new Response('no', { status: 500 });
    if (resend === 'conflict') return new Response('{"name":"invalid_idempotent_request"}', { status: 409 });
    mails.push({ ...JSON.parse(String(init.body)), key: (init.headers as Record<string, string>)['idempotency-key'] });
    return new Response('{"id":"em_1"}');
  }) as typeof fetch);
});

const env = (over: Partial<WebhookEnv> = {}): WebhookEnv => ({
  DB: db, GITHUB_WEBHOOK_SECRET: SECRET, ADMIN_EMAILS: `${ELISA}, ${OWNER}`, RESEND_API_KEY: 're_test_unit', SITE_URL: SITE,
  OWNER_EMAIL: OWNER, EMAIL_FROM: 'EPmusic <orders@epmusic.test>', GITHUB_ISSUES_TOKEN: 'ghp_FAKEFAKEFAKE', ...over,
});

const sign = (raw: string, secret = SECRET) => `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
let deliveryN = 0;
function post(event: string, payload: unknown, o: { delivery?: string; sig?: string | null; raw?: string } = {}): Request {
  const raw = o.raw ?? JSON.stringify(payload);
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-github-event': event, 'x-github-delivery': o.delivery ?? `d-${++deliveryN}` };
  if (o.sig !== null) headers['x-hub-signature-256'] = o.sig ?? sign(raw);
  return new Request(`${SITE}/api/github-webhook`, { method: 'POST', headers, body: raw });
}
const run = (r: Request, e = env()) => handleGithubWebhook(r, e, { fetch: f, now: () => NOW });
const repo = { full_name: 'rdaswav/epmusic' };

async function storeReport(id: string, n: number, message = 'The heading is too close to the photo.') {
  await db.prepare('INSERT INTO reports (id, type, message, page, viewport, name, screenshot_key, issue_url, created_at) VALUES (?, ?, ?, ?, NULL, NULL, NULL, ?, ?)')
    .bind(id, 'design', message, '/musicals', `https://github.com/rdaswav/epmusic/issues/${n}`, NOW.toISOString()).run();
}
function issueOf(n: number, reporter: string | null = ELISA, labels = ['from-elisa', 'design', 'status:received']) {
  const id = `rpt_${n}0000000-aaaa`;
  const issue = gh.addIssue({ number: n, labels, body: `${reportMeta(id, reporter)}\n\`\`\`text\nmsg\n\`\`\`` });
  return { id, issue };
}
const payloadIssue = (i: { number: number; state: string; state_reason: string | null; body: string; labels: string[] }) =>
  ({ number: i.number, state: i.state, state_reason: i.state_reason, body: i.body, labels: i.labels.map((name) => ({ name })) });
const labeled = (n: number, label: string) => {
  const i = gh.issues.get(n)!;
  if (!i.labels.includes(label)) i.labels.push(label);
  return { action: 'labeled', label: { name: label }, issue: payloadIssue(i), repository: repo };
};
const auditRows = async () => (await db.prepare('SELECT email, action, detail FROM admin_audit ORDER BY id').all<{ email: string; action: string; detail: string }>()).results;

describe('signature and request checks', () => {
  it('verifies GitHub\'s sha256 signature in constant time and refuses every near miss', async () => {
    const raw = new TextEncoder().encode('{"a":1}');
    expect(await verifySignature(SECRET, raw, sign('{"a":1}'))).toBe(true);
    expect(await verifySignature(SECRET, raw, sign('{"a":2}'))).toBe(false);
    expect(await verifySignature(SECRET, raw, sign('{"a":1}', 'other-secret'))).toBe(false);
    expect(await verifySignature(SECRET, raw, sign('{"a":1}').toUpperCase())).toBe(false);
    expect(await verifySignature(SECRET, raw, sign('{"a":1}').replace('sha256=', 'sha1='))).toBe(false);
    expect(await verifySignature(SECRET, raw, sign('{"a":1}').slice(0, -2))).toBe(false);
    expect(await verifySignature(SECRET, raw, null)).toBe(false);
    expect(await verifySignature('', raw, sign('{"a":1}', ''))).toBe(false);
  });

  it('refuses unsigned, wrongly signed and tampered deliveries with 401, before reading anything', async () => {
    const p = { zen: 'x', repository: repo };
    expect((await run(post('issues', p, { sig: null }))).status).toBe(401);
    expect((await run(post('issues', p, { sig: sign('{}') }))).status).toBe(401);
    expect((await run(post('issues', p, { sig: sign(JSON.stringify(p), 'wrong-secret') }))).status).toBe(401);
    const tampered = post('issues', p, { raw: JSON.stringify({ ...p, zen: 'y' }), sig: sign(JSON.stringify(p)) });
    const res = await run(tampered);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ ok: false, error: 'bad_signature' });
    expect(gh.calls).toEqual([]);
    expect(mails).toEqual([]);
  });

  it('fails closed (503) without GITHUB_WEBHOOK_SECRET, answers 405 to GET and 413 to a huge body', async () => {
    expect((await run(post('ping', { repository: repo }), env({ GITHUB_WEBHOOK_SECRET: '' }))).status).toBe(503);
    expect((await run(post('ping', { repository: repo }), env({ GITHUB_WEBHOOK_SECRET: undefined }))).status).toBe(503);
    expect((await run(new Request(`${SITE}/api/github-webhook`))).status).toBe(405);
    const big = 'x'.repeat(MAX_WEBHOOK_BYTES + 1);
    expect((await run(post('issues', null, { raw: big, sig: sign(big) }))).status).toBe(413);
  });

  it('needs the event and delivery headers; answers ping; ignores other repositories and events', async () => {
    const bad = post('issues', { repository: repo }, { delivery: 'bad id with spaces' });
    expect((await run(bad)).status).toBe(400);
    expect((await run(post('ping', { zen: 'Keep it simple', repository: repo }))).status).toBe(200);
    expect((await run(post('issues', { action: 'labeled', repository: { full_name: 'someone/else' } }))).status).toBe(202);
    expect((await run(post('push', { repository: repo }))).status).toBe(202);
    expect((await run(post('issues', null, { raw: 'not json', sig: sign('not json') }))).status).toBe(400);
    expect(mails).toEqual([]);
  });
});

describe('status emails', () => {
  it('a question: emails the signed-in reporter, from Claude, linking to the admin area only', async () => {
    const { id } = issueOf(12);
    await storeReport(id, 12);
    const res = await run(post('issues', labeled(12, 'status:needs-info'), { delivery: 'abc-1' }));
    expect(res.status).toBe(200);
    expect(mails).toHaveLength(1);
    const m = mails[0]!;
    expect(m.to).toEqual([ELISA]);
    expect(m.from).toBe('"Claude, the EPmusic website assistant (AI)" <orders@epmusic.test>');
    expect(m.reply_to).toBe(OWNER);
    expect(m.subject).toBe('A question about your report #12');
    expect(m.text).toContain('this is Claude, the AI assistant');
    expect(m.text).toContain(`${SITE}/manage/#reports`);
    expect(m.text).toContain('The heading is too close to the photo.');
    expect(m.text + m.html).not.toMatch(/github\.com/);
    expect(await auditRows()).toEqual([{ email: ELISA, action: 'status-email', detail: 'delivery abc-1 #12 question' }]);
  });

  it('handles one delivery once: a redelivery of the same id sends nothing more', async () => {
    issueOf(12);
    const p = labeled(12, 'status:needs-info');
    expect((await run(post('issues', p, { delivery: 'same-1' }))).status).toBe(200);
    const again = await run(post('issues', p, { delivery: 'same-1' }));
    expect(again.status).toBe(200);
    expect((await again.json() as any).results).toEqual([{ issue: 12, did: 'already handled' }]);
    expect(mails).toHaveLength(1);
  });

  it('a question asked by a comment and a label together gives one email', async () => {
    issueOf(12);
    await run(post('issues', labeled(12, 'status:needs-info')));
    const c = gh.comment(12, `${CLIENT_MARKER}\nWhich phone did you use?`);
    await run(post('issue_comment', { action: 'created', comment: c, issue: payloadIssue(gh.issues.get(12)!), repository: repo }));
    expect(mails).toHaveLength(1);
  });

  it('a client-visible comment while the report waits for her answer is a question; others send nothing', async () => {
    issueOf(14, ELISA, ['from-elisa', 'status:needs-info']);
    const internal = gh.comment(14, 'Internal: could not reproduce');
    expect((await run(post('issue_comment', { action: 'created', comment: internal, issue: payloadIssue(gh.issues.get(14)!), repository: repo }))).status).toBe(202);
    const stranger = gh.comment(14, `${CLIENT_MARKER}\nHi`, 'NONE');
    expect((await run(post('issue_comment', { action: 'created', comment: stranger, issue: payloadIssue(gh.issues.get(14)!), repository: repo }))).status).toBe(202);
    const shown = gh.comment(14, `${CLIENT_MARKER}\nWhich page was it?`);
    expect((await run(post('issue_comment', { action: 'created', comment: shown, issue: payloadIssue(gh.issues.get(14)!), repository: repo }))).status).toBe(200);
    expect(mails.map((m) => m.subject)).toEqual(['A question about your report #14']);
    issueOf(15, ELISA, ['from-elisa', 'status:working']);
    const noQuestion = gh.comment(15, `${CLIENT_MARKER}\nWe are on it.`);
    expect((await run(post('issue_comment', { action: 'created', comment: noQuestion, issue: payloadIssue(gh.issues.get(15)!), repository: repo }))).status).toBe(202);
    expect(mails).toHaveLength(1);
  });

  it('ready to look at: includes the newest client-visible preview address, never an internal one', async () => {
    issueOf(20);
    gh.comment(20, 'Internal https://internal.sub.workers.dev/');
    gh.comment(20, `${CLIENT_MARKER}\nHave a look: https://fix-issue-20-epmusic.sub.workers.dev/musicals`);
    await run(post('issues', labeled(20, 'status:preview')));
    expect(mails[0]!.subject).toBe('Ready to look at: your report #20');
    expect(mails[0]!.text).toContain('Look at the change: https://fix-issue-20-epmusic.sub.workers.dev/musicals');
    expect(mails[0]!.text).not.toContain('internal.sub');
  });

  it('nobody outside ADMIN_EMAILS is ever emailed, and an anonymous report emails nobody', async () => {
    issueOf(30, 'someone@else.test');
    issueOf(31, null);
    expect((await run(post('issues', labeled(30, 'status:needs-info')))).status).toBe(200);
    expect((await run(post('issues', labeled(31, 'status:needs-info')))).status).toBe(200);
    expect(mails).toEqual([]);
    expect(await auditRows()).toEqual([]);
  });

  it('only report issues count: an issue without from-elisa, or another label, does nothing', async () => {
    issueOf(40, ELISA, ['bug']);
    expect((await run(post('issues', labeled(40, 'status:needs-info')))).status).toBe(202);
    issueOf(41);
    expect((await run(post('issues', labeled(41, 'class:safe')))).status).toBe(202);
    expect((await run(post('issues', { action: 'opened', issue: payloadIssue(gh.issues.get(41)!), repository: repo }))).status).toBe(202);
    expect(mails).toEqual([]);
  });

  it('a failed email answers 500 and records nothing, so redelivering it sends it', async () => {
    issueOf(12);
    const p = labeled(12, 'status:needs-info');
    resend = 'fail';
    expect((await run(post('issues', p, { delivery: 'retry-1' }))).status).toBe(500);
    expect(await auditRows()).toEqual([]);
    resend = 'ok';
    expect((await run(post('issues', p, { delivery: 'retry-1' }))).status).toBe(200);
    expect(mails).toHaveLength(1);
  });

  it('without Resend or SITE_URL nothing is sent and the delivery still succeeds', async () => {
    issueOf(12);
    expect((await run(post('issues', labeled(12, 'status:needs-info')), env({ RESEND_API_KEY: '' }))).status).toBe(200);
    expect((await run(post('issues', labeled(12, 'status:needs-info')), env({ SITE_URL: '' }))).status).toBe(200);
    expect(mails).toEqual([]);
  });
});

describe('merge and live', () => {
  const prBody = '## Summary\nInternal.\n\n## For Elisa:\nThe photo on the home page now shows faces.\n\n## Class\nclass:safe\n\nCloses #50';

  it('a merged pull request emails "it is live" with the For Elisa text and labels the issue status:live; the closing of the issue sends nothing more', async () => {
    const { id } = issueOf(50, ELISA, ['from-elisa', 'status:approved', 'status:preview']);
    await storeReport(id, 50);
    const pr = gh.addPull({ number: 51, body: prBody, labels: ['class:safe', 'status:approved'], state: 'closed', merged_at: NOW.toISOString() });
    const res = await run(post('pull_request', { action: 'closed', pull_request: { ...pr, merged: true, labels: pr.labels.map((name) => ({ name })) }, repository: repo }, { delivery: 'merge-1' }));
    expect(res.status).toBe(200);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toBe('It is live: your report #50');
    expect(mails[0]!.text).toContain('What changed:\n\nThe photo on the home page now shows faces.');
    expect(mails[0]!.key).toBe('gh-status-live-50');
    expect(gh.issues.get(50)!.labels).toContain('status:live');

    const issue = gh.issues.get(50)!;
    issue.state = 'closed';
    issue.state_reason = 'completed';
    expect((await run(post('issues', { action: 'closed', issue: payloadIssue(issue), repository: repo }))).status).toBe(200);
    expect((await run(post('issues', labeled(50, 'status:live')))).status).toBe(200);
    expect(mails).toHaveLength(1);
  });

  it('an issue closed as done before the merge event looks the summary up itself; a duplicate send counts as sent', async () => {
    issueOf(60);
    gh.addPull({ number: 61, body: prBody.replace('#50', '#60'), state: 'closed', merged_at: NOW.toISOString() });
    const issue = gh.issues.get(60)!;
    issue.state = 'closed';
    issue.state_reason = 'completed';
    await run(post('issues', { action: 'closed', issue: payloadIssue(issue), repository: repo }));
    expect(mails[0]!.text).toContain('The photo on the home page now shows faces.');
    // Closed as not planned: nothing.
    issueOf(62);
    const other = gh.issues.get(62)!;
    other.state = 'closed';
    other.state_reason = 'not_planned';
    expect((await run(post('issues', { action: 'closed', issue: payloadIssue(other), repository: repo }))).status).toBe(202);
    // Resend says the key was already used with a different email (the other delivery won): recorded as sent.
    issueOf(63);
    resend = 'conflict';
    expect((await run(post('issues', labeled(63, 'status:live')))).status).toBe(200);
    expect((await auditRows()).map((r) => r.detail)).toEqual([expect.stringMatching(/#60 live$/), expect.stringMatching(/#63 live$/)]);
  });

  it('a pull request closed without merging, or not closing a report issue, does nothing', async () => {
    issueOf(70);
    const pr = gh.addPull({ number: 71, body: 'Closes #70', state: 'closed' });
    expect((await run(post('pull_request', { action: 'closed', pull_request: { ...pr, merged: false }, repository: repo }))).status).toBe(202);
    const pr2 = gh.addPull({ number: 72, body: 'No link', state: 'closed', merged_at: NOW.toISOString() });
    expect((await run(post('pull_request', { action: 'closed', pull_request: { ...pr2, merged: true }, repository: repo }))).status).toBe(202);
    expect(mails).toEqual([]);
    expect(gh.writes()).toEqual([]);
  });

  it('new commits after her decision clear it on the pull request and the issue and make it ready to look at again', async () => {
    issueOf(80, ELISA, ['from-elisa', 'status:preview', 'status:approved']);
    const pr = gh.addPull({ number: 81, body: 'Closes #80', labels: ['class:safe', 'status:approved'] });
    const p = { action: 'synchronize', pull_request: { ...pr, labels: pr.labels.map((name) => ({ name })) }, repository: repo };
    const res = await run(post('pull_request', p, { delivery: 'sync-1' }));
    expect(res.status).toBe(200);
    expect(gh.pulls.get(81)!.labels).toEqual(['class:safe']);
    expect(gh.issues.get(80)!.labels).toEqual(['from-elisa', 'status:preview']);
    expect((await auditRows())[0]).toMatchObject({ action: 'github-webhook', detail: 'delivery sync-1 #80 new commits on pull request #81: decision cleared, ready to look at again' });
    const writes = gh.writes().length;
    expect((await run(post('pull_request', p, { delivery: 'sync-1' }))).status).toBe(200);
    expect(gh.writes().length).toBe(writes);
    // Without a decision on the pull request, new commits change nothing.
    const plain = gh.addPull({ number: 82, body: 'Closes #80', labels: ['class:safe'] });
    expect((await run(post('pull_request', { action: 'synchronize', pull_request: plain, repository: repo }))).status).toBe(202);
  });

  it('a GitHub failure while labelling answers 500', async () => {
    issueOf(90, ELISA, ['from-elisa', 'status:approved']);
    const pr = gh.addPull({ number: 91, body: 'Closes #90', labels: ['status:approved'] });
    gh.state.failWrites = true;
    expect((await run(post('pull_request', { action: 'synchronize', pull_request: pr, repository: repo }))).status).toBe(500);
  });
});
