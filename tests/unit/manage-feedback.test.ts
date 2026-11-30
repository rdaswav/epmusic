// C-21: the feedback loop inside /api/manage/: the reports list with status, preview, thread and For Elisa text;
// Looks good / Needs more work; replies; What's changed. Same session, allowlist, CSRF and audit as every manage
// route, plus a rate limit per address. GitHub and Resend are mocked; nothing returned points at GitHub.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLIENT_MARKER, reportMeta } from '../../src/lib/feedback';
import { FEEDBACK_TEXT, WRITES_PER_HOUR } from '../../src/lib/manage-feedback';
import type { ManageDeps, ManageEnv } from '../../src/lib/manage-handler';
import { resetDb } from './helpers/d1';
import { fakeGithub } from './helpers/fake-github';
import { ADMIN, OWNER, baseEnv, call, mailbox, signIn, startHarness, type Harness } from './helpers/manage';

let h: Harness;
beforeAll(async () => { h = await startHarness(); }, 60000);
afterAll(async () => { await h?.dispose(); });

let gh: ReturnType<typeof fakeGithub>;
let deps: ManageDeps & { mails: ReturnType<typeof mailbox>['mails'] };
let token: string;
const ghEnv = (over: Partial<ManageEnv> = {}) => baseEnv(h, { GITHUB_ISSUES_TOKEN: 'ghp_FAKEFAKEFAKE', ...over });
beforeEach(async () => {
  await resetDb(h.db);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  gh = fakeGithub();
  const box = mailbox();
  deps = { fetch: gh.wrap(box.fetch), mails: box.mails };
  token = await signIn(ghEnv(), deps);
});

const at = (i: number) => new Date(Date.UTC(2026, 10, 1, 9) + i * 60_000).toISOString();
async function report(id: string, n: number | null, i = 1, message = `Report ${id}`) {
  await h.db.prepare('INSERT INTO reports (id, type, message, page, viewport, name, screenshot_key, issue_url, created_at) VALUES (?, ?, ?, ?, NULL, NULL, NULL, ?, ?)')
    .bind(id, 'design', message, '/musicals', n ? `https://github.com/rdaswav/epmusic/issues/${n}` : null, at(i)).run();
  if (n) gh.addIssue({ number: n, body: `${reportMeta(id, ADMIN)}\n\`\`\`text\n${message}\n\`\`\``, labels: ['from-elisa', 'design', 'status:received'] });
}
const label = (n: number, ...l: string[]) => { gh.issues.get(n)!.labels.push(...l); };
const list = (env = ghEnv()) => call(env, deps, 'reports', { cookie: token });
const decide = (id: string, body: unknown, o: { env?: ManageEnv; origin?: string | null; cookie?: string | null } = {}) =>
  call(o.env ?? ghEnv(), deps, `reports/${id}/decision`, { body, cookie: o.cookie === undefined ? token : o.cookie, origin: o.origin });
const replyTo = (id: string, body: unknown, env = ghEnv()) => call(env, deps, `reports/${id}/reply`, { body, cookie: token });
const auditOf = async (action: string) =>
  (await h.db.prepare('SELECT email, detail FROM admin_audit WHERE action = ? ORDER BY id').bind(action).all<{ email: string; detail: string }>()).results;

describe('GET /api/manage/reports with GitHub', () => {
  it('gives each report its status in plain words, preview, For Elisa text and the client-visible thread only', async () => {
    await report('rpt_a', 3, 1);
    await report('rpt_b', 4, 2);
    await report('rpt_mail', null, 3);
    label(3, 'status:working', 'status:preview');
    gh.comment(3, 'Internal: crop changed in Hero.astro, see https://github.com/rdaswav/epmusic/pull/9');
    gh.comment(3, `${CLIENT_MARKER}\nThe photo is fixed. Have a look: https://fix-issue-3-epmusic.sub.workers.dev/`);
    gh.comment(3, `${CLIENT_MARKER}\nSneaky`, 'NONE');
    gh.addPull({ number: 9, body: '## For Elisa:\nThe cast photo now shows faces.\n\n## Class\nclass:safe\n\nCloses #3', labels: ['class:safe'] });
    label(4, 'status:needs-info');
    gh.comment(4, `${CLIENT_MARKER}\nWhich phone was it on?`);

    const res = await list();
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.github).toBe('ok');
    expect(body.waiting).toBe(2);
    const [mail, b, a] = body.reports;
    expect(a).toMatchObject({
      id: 'rpt_a', reference: '#3', status: 'ready', statusText: 'Ready for you to look at.', waiting: true, issueUrl: null,
      previewUrl: 'https://fix-issue-3-epmusic.sub.workers.dev/', forElisa: 'The cast photo now shows faces.', canDecide: true, canReply: true,
    });
    expect(a.thread).toEqual([{ from: 'team', at: expect.any(String), text: 'The photo is fixed. Have a look: https://fix-issue-3-epmusic.sub.workers.dev/' }]);
    expect(b).toMatchObject({ status: 'needs-info', statusText: 'We have a question for you.', waiting: true, canDecide: false, canReply: true, previewUrl: null, forElisa: null });
    expect(mail).toMatchObject({ status: 'not-filed', reference: null, canReply: false, canDecide: false, thread: [] });
    const text = JSON.stringify(body);
    expect(text).not.toContain('github.com');
    expect(text).not.toContain('Internal');
    expect(text).not.toContain('Sneaky');
    expect(gh.calls.every((c) => c.method === 'GET' && c.auth === 'Bearer ghp_FAKEFAKEFAKE')).toBe(true);
  });

  it('still lists from D1 when GitHub is down, and says so', async () => {
    await report('rpt_a', 3);
    gh.state.down = true;
    const body = await (await list()).json() as any;
    expect(body).toMatchObject({ ok: true, github: 'unavailable', waiting: null });
    expect(body.reports[0]).toMatchObject({ id: 'rpt_a', status: 'received', canDecide: false, canReply: false });
  });
});

describe('POST /api/manage/reports/<id>/decision', () => {
  beforeEach(async () => {
    await report('rpt_a', 3);
    label(3, 'status:preview');
    gh.addPull({ number: 9, body: 'Closes #3', labels: ['class:safe'] });
    gh.addPull({ number: 10, body: 'Closes #99', labels: [] });
  });

  it('Looks good: labels the issue and its open pull request status:approved, posts her comment, audits', async () => {
    const res = await decide('rpt_a', { decision: 'approve', note: 'Lovely, thank you @octocat' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, message: FEEDBACK_TEXT.approved, status: 'approved', statusText: 'You said it looks good. It will go live soon.', decision: 'Looks good' });
    expect(gh.issues.get(3)!.labels).toContain('status:approved');
    expect(gh.pulls.get(9)!.labels).toEqual(['class:safe', 'status:approved']);
    expect(gh.pulls.get(10)!.labels).toEqual([]);
    const c = gh.issues.get(3)!.comments.at(-1)!;
    expect(c.body).toBe('<!-- from-client -->\n<!-- epmusic-decision approve -->\n**Looks good**\n\n```text\nLovely, thank you @octocat\n```');
    expect(await auditOf('report-decision')).toEqual([{ email: ADMIN, detail: 'rpt_a #3 looks good with a note (26 characters); pull requests #9' }]);
    // Her own words come back in her thread.
    const listed = await (await list()).json() as any;
    expect(listed.reports[0].status).toBe('approved');
    expect(listed.reports[0].thread.at(-1)).toMatchObject({ from: 'you', decision: 'approve', text: 'Lovely, thank you @octocat' });
  });

  it('Needs more work: needs a note, swaps the labels', async () => {
    expect((await decide('rpt_a', { decision: 'changes' })).status).toBe(400);
    expect(((await (await decide('rpt_a', { decision: 'changes', note: '   ' })).json()) as any).message).toBe(FEEDBACK_TEXT.noteRequired);
    await decide('rpt_a', { decision: 'approve' });
    const res = await decide('rpt_a', { decision: 'changes', note: 'The photo is still too low.' });
    expect(res.status).toBe(200);
    expect(gh.issues.get(3)!.labels).toContain('status:changes-requested');
    expect(gh.issues.get(3)!.labels).not.toContain('status:approved');
    expect(gh.pulls.get(9)!.labels).toEqual(['class:safe', 'status:changes-requested']);
  });

  it('refuses a bad decision, a long note, control characters, and a report with nothing to look at yet', async () => {
    expect((await decide('rpt_a', { decision: 'merge' })).status).toBe(400);
    expect((await decide('rpt_a', { decision: 'approve', note: 'x'.repeat(2001) })).status).toBe(400);
    expect((await decide('rpt_a', { decision: 'approve', note: 'a\u0000b' })).status).toBe(400);
    expect((await decide('rpt_a', { decision: 'approve', note: 5 })).status).toBe(400);
    await report('rpt_new', 5, 2);
    const res = await decide('rpt_new', { decision: 'approve' });
    expect(res.status).toBe(409);
    expect((await res.json() as any).error).toBe('not_ready');
    expect(gh.writes()).toEqual([]);
  });

  it('404 for an unknown report, 409 for one sent by email only or whose issue is not this report, 503 without the token', async () => {
    expect((await decide('rpt_nope', { decision: 'approve' })).status).toBe(404);
    await report('rpt_mail', null, 2);
    expect((await decide('rpt_mail', { decision: 'approve' })).status).toBe(409);
    await report('rpt_x', null, 3);
    await h.db.prepare("UPDATE reports SET issue_url = 'https://github.com/rdaswav/epmusic/issues/3' WHERE id = 'rpt_x'").run();
    const res = await decide('rpt_x', { decision: 'approve' });
    expect(res.status).toBe(409);
    expect((await decide('rpt_a', { decision: 'approve' }, { env: baseEnv(h) })).status).toBe(503);
    expect(gh.writes()).toEqual([]);
  });

  it('goes through the same gate as every manage route: session, allowlist, same origin, JSON', async () => {
    expect((await decide('rpt_a', { decision: 'approve' }, { cookie: null })).status).toBe(401);
    expect((await decide('rpt_a', { decision: 'approve' }, { origin: 'https://evil.test' })).status).toBe(403);
    expect((await decide('rpt_a', { decision: 'approve' }, { origin: null })).status).toBe(403);
    expect((await call(ghEnv(), deps, 'reports/rpt_a/decision', { raw: 'decision=approve', contentType: 'application/x-www-form-urlencoded', cookie: token })).status).toBe(415);
    expect((await call(ghEnv(), deps, 'reports/rpt_a/decision', { cookie: token })).status).toBe(405);
    expect((await decide('rpt_a', { decision: 'approve' }, { env: ghEnv({ ADMIN_EMAILS: OWNER }) })).status).toBe(401);
    expect((await call(ghEnv(), deps, 'reports/../../x/decision', { body: {}, cookie: token })).status).toBe(404);
    expect(gh.writes()).toEqual([]);
  });

  it('is rate limited per address', async () => {
    for (let i = 0; i < WRITES_PER_HOUR; i++) expect((await decide('rpt_a', { decision: 'approve' })).status).toBe(200);
    const res = await decide('rpt_a', { decision: 'approve' });
    expect(res.status).toBe(429);
  });

  it('a GitHub failure answers 502 and says to try again; a pull request label failure is recorded for the owner', async () => {
    gh.state.failWrites = true;
    const res = await decide('rpt_a', { decision: 'approve' });
    expect(res.status).toBe(502);
    expect((await res.json() as any).message).toBe(FEEDBACK_TEXT.githubDown);
    gh.state.failWrites = false;
    gh.state.failPullLabels = true;
    expect((await decide('rpt_a', { decision: 'approve' })).status).toBe(200);
    expect((await auditOf('report-decision'))[0]!.detail).toBe('rpt_a #3 looks good; the pull request labels could not be changed');
  });
});

describe('POST /api/manage/reports/<id>/reply', () => {
  it('posts her message as a from-client comment; answering a question moves the report back to working', async () => {
    await report('rpt_a', 3);
    label(3, 'status:needs-info');
    const res = await replyTo('rpt_a', { message: 'It was on my iPhone.\nOn the home page.' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, message: FEEDBACK_TEXT.replySent, status: 'working', statusText: 'We are working on it.' });
    expect(gh.issues.get(3)!.comments.at(-1)!.body).toBe('<!-- from-client -->\n\n```text\nIt was on my iPhone.\nOn the home page.\n```');
    expect(gh.issues.get(3)!.labels).not.toContain('status:needs-info');
    expect(gh.issues.get(3)!.labels).toContain('status:working');
    expect(await auditOf('report-reply')).toEqual([{ email: ADMIN, detail: 'rpt_a #3 (38 characters); question answered' }]);
  });

  it('needs a message of at most 4000 characters', async () => {
    await report('rpt_a', 3);
    expect((await replyTo('rpt_a', {})).status).toBe(400);
    expect((await replyTo('rpt_a', { message: 'x'.repeat(4001) })).status).toBe(400);
    expect((await replyTo('rpt_a', { message: 'ok' })).status).toBe(200);
    expect(gh.issues.get(3)!.labels).not.toContain('status:working');
  });
});

describe('GET /api/manage/changes', () => {
  it('lists merged changes with a For Elisa text, newest first, with the reports they answer and no GitHub address', async () => {
    await report('rpt_a', 3);
    gh.addPull({ number: 9, state: 'closed', merged_at: '2026-11-20T00:00:00Z', body: '## For Elisa:\nThe cast photo shows faces.\n\nCloses #3' });
    gh.addPull({ number: 11, state: 'closed', merged_at: '2026-11-25T00:00:00Z', body: '## For Elisa:\nThe footer phone number is bigger.\n\nSee https://github.com/rdaswav/epmusic/pull/11' });
    gh.addPull({ number: 12, state: 'closed', merged_at: '2026-11-26T00:00:00Z', body: 'Internal refactor, no For Elisa section' });
    gh.addPull({ number: 13, state: 'closed', merged_at: null, body: '## For Elisa:\nNever merged.' });
    const res = await call(ghEnv(), deps, 'changes', { cookie: token });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true, github: 'ok',
      changes: [
        { mergedAt: '2026-11-25T00:00:00Z', summary: 'The footer phone number is bigger.\n\nSee', reports: [] },
        { mergedAt: '2026-11-20T00:00:00Z', summary: 'The cast photo shows faces.', reports: [{ id: 'rpt_a', reference: '#3' }] },
      ],
    });
  });

  it('is empty without the token, 502 when GitHub is down, 401 signed out', async () => {
    expect(await (await call(baseEnv(h), deps, 'changes', { cookie: token })).json()).toEqual({ ok: true, github: 'off', changes: [] });
    gh.state.down = true;
    expect((await call(ghEnv(), deps, 'changes', { cookie: token })).status).toBe(502);
    expect((await call(ghEnv(), deps, 'changes')).status).toBe(401);
  });
});
