// A small in-memory GitHub for the feedback-loop tests (C-21): issues with labels and comments, pull requests, and
// the REST routes the Worker calls (src/lib/github.ts). No network: every other URL goes to `next`.
export const GH_API = 'https://api.github.com/repos/rdaswav/epmusic';

export interface FakeComment { id: number; body: string; author_association: string; created_at: string }
export interface FakeIssue { number: number; state: 'open' | 'closed'; state_reason: string | null; body: string; labels: string[]; comments: FakeComment[] }
export interface FakePull { number: number; state: 'open' | 'closed'; body: string; labels: string[]; merged_at: string | null; updated_at: string }

export function fakeGithub() {
  const issues = new Map<number, FakeIssue>();
  const pulls = new Map<number, FakePull>();
  const calls: { method: string; path: string; body: any; auth: string }[] = [];
  const state = { down: false, failWrites: false, failPullLabels: false };
  let commentId = 100;
  let clock = Date.UTC(2026, 10, 1, 9);
  const tick = () => new Date((clock += 60_000)).toISOString();

  const issueJson = (i: FakeIssue) => ({
    number: i.number, state: i.state, state_reason: i.state_reason, body: i.body,
    labels: i.labels.map((name) => ({ name })), comments: i.comments.length, html_url: `https://github.com/rdaswav/epmusic/issues/${i.number}`,
  });
  const pullJson = (p: FakePull) => ({ ...p, labels: p.labels.map((name) => ({ name })), merged: !!p.merged_at });
  const res = (status: number, body: unknown) => new Response(body === null ? null : JSON.stringify(body), { status });

  function addIssue(o: Partial<FakeIssue> & { number: number }): FakeIssue {
    const i: FakeIssue = { state: 'open', state_reason: null, body: '', labels: ['from-elisa'], comments: [], ...o };
    issues.set(i.number, i);
    return i;
  }
  function addPull(o: Partial<FakePull> & { number: number }): FakePull {
    const p: FakePull = { state: 'open', body: '', labels: [], merged_at: null, updated_at: tick(), ...o };
    pulls.set(p.number, p);
    return p;
  }
  function comment(n: number, body: string, author_association = 'OWNER'): FakeComment {
    const c = { id: ++commentId, body, author_association, created_at: tick() };
    issues.get(n)!.comments.push(c);
    return c;
  }
  const labelled = (n: number) => issues.get(n) ?? pulls.get(n);

  async function handle(method: string, url: URL, body: any): Promise<Response> {
    if (state.down) throw new Error('network');
    const path = url.pathname.slice('/repos/rdaswav/epmusic'.length);
    let m: RegExpExecArray | null;
    if (method === 'GET' && path === '/issues') {
      const label = url.searchParams.get('labels');
      return res(200, [...issues.values()].filter((i) => !label || i.labels.includes(label)).sort((a, b) => b.number - a.number).map(issueJson));
    }
    if (method === 'GET' && (m = /^\/issues\/(\d+)$/.exec(path))) {
      const i = issues.get(Number(m[1]));
      if (i) return res(200, issueJson(i));
      const p = pulls.get(Number(m[1]));
      return p ? res(200, { ...pullJson(p), pull_request: {} }) : res(404, { message: 'Not Found' });
    }
    if (method === 'GET' && (m = /^\/issues\/(\d+)\/comments$/.exec(path))) {
      const i = issues.get(Number(m[1]));
      return i ? res(200, i.comments) : res(404, { message: 'Not Found' });
    }
    if (method === 'POST' && (m = /^\/issues\/(\d+)\/comments$/.exec(path))) {
      if (state.failWrites) return res(500, { message: 'boom' });
      const i = issues.get(Number(m[1]));
      if (!i) return res(404, { message: 'Not Found' });
      return res(201, comment(i.number, String(body.body)));
    }
    if (method === 'POST' && (m = /^\/issues\/(\d+)\/labels$/.exec(path))) {
      const n = Number(m[1]);
      if (state.failWrites || (state.failPullLabels && pulls.has(n))) return res(500, { message: 'boom' });
      const t = labelled(n);
      if (!t) return res(404, { message: 'Not Found' });
      for (const l of body.labels as string[]) if (!t.labels.includes(l)) t.labels.push(l);
      return res(200, t.labels.map((name) => ({ name })));
    }
    if (method === 'DELETE' && (m = /^\/issues\/(\d+)\/labels\/(.+)$/.exec(path))) {
      const n = Number(m[1]);
      if (state.failWrites || (state.failPullLabels && pulls.has(n))) return res(500, { message: 'boom' });
      const t = labelled(n);
      const name = decodeURIComponent(m[2]!);
      if (!t || !t.labels.includes(name)) return res(404, { message: 'Label does not exist' });
      t.labels = t.labels.filter((l) => l !== name);
      return res(200, t.labels.map((x) => ({ name: x })));
    }
    if (method === 'GET' && path === '/pulls') {
      const st = url.searchParams.get('state') ?? 'open';
      return res(200, [...pulls.values()].filter((p) => st === 'all' || p.state === st).sort((a, b) => b.updated_at.localeCompare(a.updated_at)).map(pullJson));
    }
    return res(404, { message: `fake GitHub has no ${method} ${path}` });
  }

  /** Wraps another fetch: GitHub API calls are answered here, everything else goes on. */
  const wrap = (next: typeof fetch): typeof fetch => (async (input: unknown, init: RequestInit = {}) => {
    const u = String(input);
    if (!u.startsWith(GH_API)) return next(input as RequestInfo, init);
    const method = (init.method ?? 'GET').toUpperCase();
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    const url = new URL(u);
    calls.push({ method, path: url.pathname.slice('/repos/rdaswav/epmusic'.length) + url.search, body, auth: String((init.headers as Record<string, string>)?.authorization ?? '') });
    return handle(method, url, body);
  }) as typeof fetch;

  return { issues, pulls, calls, state, addIssue, addPull, comment, wrap, writes: () => calls.filter((c) => c.method !== 'GET') };
}
