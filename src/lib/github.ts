// The one small GitHub REST client the Worker uses (C-13 issues, C-21 the feedback loop). Every call uses the
// fine-grained token GITHUB_ISSUES_TOKEN (Issues: read and write, Pull requests: read, this repository only),
// a 10-second timeout, and never logs the token or a body. The base URL is api.github.com except in tests
// (githubApiBase: GITHUB_API_BASE only with a "gh_test_" token).
import { githubApiBase } from './test-overrides';

export const GITHUB_REPO = 'rdaswav/epmusic';
export const GITHUB_TIMEOUT_MS = 10_000;

export interface GithubEnv { GITHUB_ISSUES_TOKEN?: string; GITHUB_API_BASE?: string }

export const githubOn = (env: GithubEnv): boolean => typeof env.GITHUB_ISSUES_TOKEN === 'string' && !!env.GITHUB_ISSUES_TOKEN.trim();

export class GithubError extends Error {
  status: number;
  constructor(status: number, what: string) { super(`GitHub ${what} answered ${status}`); this.status = status; }
}

export interface GithubResult<T = unknown> { status: number; data: T }

/**
 * One request to `/repos/<GITHUB_REPO><path>`. Resolves with the status and the parsed JSON (null when there is
 * none); rejects only when the token is missing or the network fails. The caller decides which statuses are fine.
 */
export async function github<T = unknown>(
  env: GithubEnv, f: typeof fetch, method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown,
): Promise<GithubResult<T>> {
  const token = env.GITHUB_ISSUES_TOKEN?.trim();
  if (!token) throw new GithubError(0, 'token missing');
  const res = await f(`${githubApiBase(env)}/repos/${GITHUB_REPO}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28',
      'user-agent': 'epmusic-site', ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
  });
  const data = (await res.json().catch(() => null)) as T;
  return { status: res.status, data };
}

/** Like github(), but anything other than a 2xx (or one of `ok`) throws a GithubError naming the call, not the body. */
export async function githubOk<T = unknown>(
  env: GithubEnv, f: typeof fetch, method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown, ok: number[] = [],
): Promise<T> {
  const r = await github<T>(env, f, method, path, body);
  if ((r.status < 200 || r.status > 299) && !ok.includes(r.status)) throw new GithubError(r.status, `${method} ${path.split('?')[0]}`);
  return r.data;
}

// ---------------------------------------------------------------- shapes (only the fields the Worker reads)

export interface GhLabel { name?: unknown }
export interface GhIssue {
  number?: unknown; title?: unknown; state?: unknown; state_reason?: unknown; body?: unknown; labels?: unknown;
  html_url?: unknown; pull_request?: unknown; created_at?: unknown; closed_at?: unknown; comments?: unknown;
}
export interface GhComment { id?: unknown; body?: unknown; author_association?: unknown; created_at?: unknown; issue_url?: unknown }
export interface GhPull {
  number?: unknown; state?: unknown; body?: unknown; labels?: unknown; merged_at?: unknown; merged?: unknown; updated_at?: unknown;
  head?: { sha?: unknown } | null;
}

export const labelNames = (labels: unknown): string[] =>
  Array.isArray(labels) ? labels.map((l) => (typeof l === 'string' ? l : typeof (l as GhLabel)?.name === 'string' ? String((l as GhLabel).name) : '')).filter(Boolean) : [];

export const asNumber = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null);
export const asString = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The issue number of a stored issue address (https://github.com/<repo>/issues/<n>), else null. */
export function issueNumberOf(url: unknown): number | null {
  if (typeof url !== 'string') return null;
  const m = new RegExp(`^https://github\\.com/${GITHUB_REPO.replace('/', '\\/')}/issues/(\\d{1,9})$`).exec(url.trim());
  return m ? Number(m[1]) : null;
}

// ---------------------------------------------------------------- label writes

/** Adds labels to an issue or a pull request (the issues endpoint serves both). Throws on failure. */
export async function addLabels(env: GithubEnv, f: typeof fetch, n: number, labels: string[]): Promise<void> {
  if (!labels.length) return;
  await githubOk(env, f, 'POST', `/issues/${n}/labels`, { labels });
}

/** Removes one label; a label that is not there (404) is fine. Throws on any other failure. */
export async function removeLabel(env: GithubEnv, f: typeof fetch, n: number, label: string): Promise<void> {
  await githubOk(env, f, 'DELETE', `/issues/${n}/labels/${encodeURIComponent(label)}`, undefined, [404]);
}

export async function postComment(env: GithubEnv, f: typeof fetch, n: number, body: string): Promise<void> {
  await githubOk(env, f, 'POST', `/issues/${n}/comments`, { body });
}
