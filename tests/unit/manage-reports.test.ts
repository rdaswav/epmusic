// A-21: the read-only Support Tracker API (GET /api/manage/reports) and the Stripe address for the Home tiles
// (GET /api/manage/links). Same session, allowlist and error behaviour as the other manage routes.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { REPORTS_PAGE, REPORTS_TEXT, REPORT_MESSAGE_MAX, firstChars } from '../../src/lib/manage-reports';
import { resetDb } from './helpers/d1';
import { OWNER, baseEnv, call, mailbox, signIn, startHarness, type Harness } from './helpers/manage';
import type { ManageDeps } from '../../src/lib/manage-handler';

let h: Harness;
beforeAll(async () => { h = await startHarness(); }, 60000);
afterAll(async () => { await h?.dispose(); });

let deps: ManageDeps & { mails: ReturnType<typeof mailbox>['mails'] };
let token: string;
beforeEach(async () => {
  await resetDb(h.db);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const box = mailbox();
  deps = { fetch: box.fetch, mails: box.mails };
  token = await signIn(baseEnv(h), deps);
});

const MINUTE = 60_000;
const at = (i: number) => new Date(Date.UTC(2026, 10, 1, 9) + i * MINUTE).toISOString();

async function report(o: { id: string; message: string; at: string; type?: string; page?: string; shot?: string | null; issue?: string | null }) {
  await h.db.prepare(
    'INSERT INTO reports (id, type, message, page, viewport, name, screenshot_key, issue_url, created_at) VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, ?)',
  ).bind(o.id, o.type ?? 'design', o.message, o.page ?? '/the-prize/', o.shot ?? null, o.issue ?? null, o.at).run();
}

const list = (cursor?: string, env = baseEnv(h)) => call(env, deps, `reports${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, { cookie: token });

describe('GET /api/manage/reports', () => {
  it('refuses a request without a session, with the same answer as the other routes', async () => {
    await report({ id: 'rpt_1', message: 'Hello', at: at(1) });
    const res = await call(baseEnv(h), deps, 'reports');
    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect((await res.json() as any).error).toBe('unauthenticated');
    expect((await call(baseEnv(h), deps, 'links')).status).toBe(401);
  });

  it('re-checks the allowlist: an address removed from ADMIN_EMAILS is refused at once', async () => {
    await report({ id: 'rpt_1', message: 'Hello', at: at(1) });
    // The session is still valid, but the address is no longer on the list.
    const removed = baseEnv(h, { ADMIN_EMAILS: OWNER });
    const res = await list(undefined, removed);
    expect(res.status).toBe(401);
  });

  it('is read-only: POST is refused and nothing changes', async () => {
    await report({ id: 'rpt_1', message: 'Hello', at: at(1) });
    const res = await call(baseEnv(h), deps, 'reports', { body: {}, cookie: token });
    expect(res.status).toBe(405);
    expect((await h.db.prepare('SELECT COUNT(*) AS n FROM reports').first<{ n: number }>())!.n).toBe(1);
  });

  it('lists newest first with the fields the page shows, and says how many more pages there are', async () => {
    await report({ id: 'rpt_old', message: 'Old one', at: at(1), type: 'wording', page: '/contact/', issue: 'https://github.com/rdaswav/epmusic/issues/4' });
    await report({ id: 'rpt_new', message: 'New one', at: at(5), type: 'broken', shot: 'reports/rpt_new/shot.png' });
    const res = await list();
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    // Without GITHUB_ISSUES_TOKEN the list comes from D1 alone (C-21): github "off", no waiting count, no thread.
    const none = { title: null, previewUrl: null, forElisa: null, thread: [], canDecide: false, canReply: false, waiting: false };
    expect(body).toEqual({
      ok: true,
      nextCursor: null,
      github: 'off',
      waiting: null,
      reports: [
        { id: 'rpt_new', created: at(5), type: 'broken', page: '/the-prize/', message: 'New one', hasScreenshot: true, issueUrl: null,
          reference: null, status: 'not-filed', statusText: 'Received. The owner has it by email.', ...none },
        { id: 'rpt_old', created: at(1), type: 'wording', page: '/contact/', message: 'Old one', hasScreenshot: false, issueUrl: null,
          reference: '#4', status: 'received', statusText: 'Received. We will look at it soon.', ...none },
      ],
    });
  });

  it('never returns a screenshot key or any R2 key: a screenshot is only a yes or no', async () => {
    await report({ id: 'rpt_secret', message: 'Look', at: at(1), shot: 'reports/rpt_secret/Elisa screen.png', issue: 'https://github.com/rdaswav/epmusic/issues/9' });
    const text = await (await list()).text();
    expect(text).not.toContain('reports/');
    expect(text).not.toContain('screenshot');
    expect(text).not.toContain('Elisa screen');
    expect(text).not.toContain('key');
    expect(text).toContain('"hasScreenshot":true');
  });

  it('never passes on an issue address (C-21: Elisa is never sent to GitHub), whatever is stored', async () => {
    await report({ id: 'rpt_e', message: 'e', at: at(0), issue: 'https://github.com/rdaswav/epmusic/issues/1' });
    await report({ id: 'rpt_a', message: 'a', at: at(1), issue: 'http://github.com/rdaswav/epmusic/issues/1' });
    await report({ id: 'rpt_b', message: 'b', at: at(2), issue: 'javascript:alert(1)' });
    await report({ id: 'rpt_c', message: 'c', at: at(3), issue: 'https://example.com/x' });
    await report({ id: 'rpt_d', message: 'd', at: at(4), issue: '' });
    const body = await (await list()).json() as any;
    expect(body.reports.map((r: any) => r.issueUrl)).toEqual([null, null, null, null, null]);
    expect(JSON.stringify(body)).not.toContain('github.com');
    // Only a real issue address of this repository gives a reference.
    expect(body.reports.map((r: any) => r.reference)).toEqual([null, null, null, null, '#1']);
  });

  it('trims the message to 400 characters on the server, by characters not bytes', async () => {
    await report({ id: 'rpt_long', message: `   ${'a'.repeat(499)}`, at: at(1) });
    // 399 letters and an emoji (one character, two code units): the cut must not split the emoji.
    await report({ id: 'rpt_emoji', message: `${'b'.repeat(399)}😀tail`, at: at(2) });
    const body = await (await list()).json() as any;
    const [emoji, long] = body.reports;
    expect(Array.from(long.message)).toHaveLength(REPORT_MESSAGE_MAX);
    expect(long.message).toBe('a'.repeat(400));
    expect(emoji.message.endsWith('😀')).toBe(true);
    expect(Array.from(emoji.message)).toHaveLength(REPORT_MESSAGE_MAX);
  });

  it('pages 25 at a time, the cursor holds the place when a new report arrives, and the last page has no cursor', async () => {
    for (let i = 0; i < 60; i++) await report({ id: `rpt_${String(i).padStart(3, '0')}`, message: `m${i}`, at: at(i) });
    const first = await (await list()).json() as any;
    expect(first.reports).toHaveLength(REPORTS_PAGE);
    expect(first.reports[0].message).toBe('m59');
    expect(first.reports.at(-1).message).toBe('m35');
    expect(typeof first.nextCursor).toBe('string');

    // Someone sends a report between two pages: it is newer, so it does not shift the second page.
    await report({ id: 'rpt_zzz', message: 'arrived late', at: at(120) });
    const second = await (await list(first.nextCursor)).json() as any;
    expect(second.reports[0].message).toBe('m34');
    expect(second.reports.at(-1).message).toBe('m10');
    const third = await (await list(second.nextCursor)).json() as any;
    expect(third.reports.map((r: any) => r.message)).toEqual(['m9', 'm8', 'm7', 'm6', 'm5', 'm4', 'm3', 'm2', 'm1', 'm0']);
    expect(third.nextCursor).toBeNull();
  });

  it('breaks a tie on the same time by id, so a page boundary inside a tie repeats and skips nothing', async () => {
    // 25 reports from at(10) to at(34), then two more at at(10) with the same time as the oldest of them (m0).
    for (let i = 0; i < REPORTS_PAGE; i++) await report({ id: `rpt_${String(100 + i).padStart(3, '0')}`, message: `m${i}`, at: at(10 + i) });
    await report({ id: 'rpt_tie_a', message: 'tie-a', at: at(10) });
    await report({ id: 'rpt_tie_b', message: 'tie-b', at: at(10) });
    const first = await (await list()).json() as any;
    expect(first.reports).toHaveLength(REPORTS_PAGE);
    expect(first.reports.at(-1).message).toBe('tie-b');
    const second = await (await list(first.nextCursor)).json() as any;
    expect(second.reports.map((r: any) => r.message)).toEqual(['tie-a', 'm0']);
    expect(second.nextCursor).toBeNull();
  });

  it('refuses a cursor it did not make with a 400 and the page wording', async () => {
    await report({ id: 'rpt_1', message: 'Hello', at: at(1) });
    for (const bad of ['not-a-cursor', 'W10', btoa('["x"]').replace(/=+$/, '')]) {
      const res = await list(bad);
      expect(res.status, bad).toBe(400);
      expect(await res.json()).toMatchObject({ ok: false, error: 'bad_request', message: REPORTS_TEXT.badCursor });
    }
  });

  it('an empty table gives an empty list and no cursor', async () => {
    expect(await (await list()).json()).toEqual({ ok: true, nextCursor: null, github: 'off', waiting: null, reports: [] });
  });
});

describe('GET /api/manage/links', () => {
  it('gives the Stripe dashboard in test mode for a test key, live for a live key, and no key', async () => {
    const test = await (await call(baseEnv(h, { STRIPE_SECRET_KEY: 'sk_test_unit' }), deps, 'links', { cookie: token })).text();
    expect(JSON.parse(test)).toEqual({ ok: true, stripeDashboardUrl: 'https://dashboard.stripe.com/test/' });
    expect(test).not.toContain('sk_');
    const live = await (await call(baseEnv(h, { STRIPE_SECRET_KEY: 'sk_live_unit' }), deps, 'links', { cookie: token })).json() as any;
    expect(live.stripeDashboardUrl).toBe('https://dashboard.stripe.com/');
    const none = await (await call(baseEnv(h), deps, 'links', { cookie: token })).json() as any;
    expect(none.stripeDashboardUrl).toBe('https://dashboard.stripe.com/test/');
  });

  it('is not a way to read anything else: the answer has only the one address', async () => {
    const body = await (await call(baseEnv(h, { STRIPE_SECRET_KEY: 'sk_live_unit' }), deps, 'links', { cookie: token })).json() as any;
    expect(Object.keys(body).sort()).toEqual(['ok', 'stripeDashboardUrl']);
  });
});

describe('firstChars', () => {
  it('cuts by characters, so an emoji is kept whole', () => {
    expect(firstChars('ab😀cd', 3)).toBe('ab😀');
    expect(firstChars('ab', 5)).toBe('ab');
  });
});
