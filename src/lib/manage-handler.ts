// One entry point for every /api/manage/* route (C-16), so no route can skip the gate. Order:
//   1. ADMIN_EMAILS, ADMIN_SESSION_SECRET and DB present         -> else 503 (fail closed)
//   2. login / verify / logout and passkey/login/*: their own handlers (admin-auth.ts, admin-passkeys.ts)
//   3. unknown path                                              -> 401 without a session, else 404
//   4. wrong method                                              -> 405
//   5. POST: same-origin Origin header and Content-Type          -> 403 / 415 (CSRF)
//   6. a valid session, address still in ADMIN_EMAILS           -> else 401
//   7. the route. GETs never change anything.
// Request and response shapes: deliverables/H-manage-api.md.
import type { Catalogue } from './catalogue';
import { handleListPasskeys, handleLoginOptions, handleLoginVerify, handleRegisterOptions, handleRegisterVerify, handleRemovePasskey } from './admin-passkeys';
import {
  adminConfig, fail, guardWrite, handleLogin, handleLogout, handleVerify, json, latestAudit, MANAGE_TEXT, notConfigured, requireSession,
  type AuthDeps,
} from './admin-auth';
import {
  handleDeleteFile, handleDownloadFile, handleListFiles, handleUploadAbort, handleUploadComplete, handleUploadPart, handleUploadStart,
  type FilesEnv,
} from './manage-files';
import { handleListOrders, handleOrderDetail, handleOrderResend, stripeDashboardHome, type OrdersEnv } from './manage-orders';
import { handleChanges, handleDecision, handleReply, type FeedbackEnv } from './manage-feedback';
import { handleAssistantChat, handleAssistantDraft, handleAssistantSubmit, type AssistantEnv } from './manage-assistant';
import { handleListReports, type ReportsEnv } from './manage-reports';
import type { SendLinksArgs } from './resend-handler';

export const MANAGE_PREFIX = '/api/manage/';

export type ManageEnv = FilesEnv & OrdersEnv & ReportsEnv & FeedbackEnv & AssistantEnv;
export interface ManageDeps extends AuthDeps {
  catalogue?: Catalogue;
  sendLinks?: (args: SendLinksArgs) => Promise<void>;
}

type Route = { method: 'GET' | 'POST'; types?: readonly string[]; run: (r: Request, env: ManageEnv, email: string, deps: ManageDeps, param: string) => Promise<Response> };

const ROUTES: { re: RegExp; route: Route }[] = [
  { re: /^session$/, route: { method: 'GET', run: async (_r, _e, email) => json({ ok: true, email }) } },
  // Passkeys (admin-passkeys.ts): add one, list them, remove one. Signing in with one is handled before this table.
  { re: /^passkey\/register\/options$/, route: { method: 'POST', run: (r, env, m, deps) => handleRegisterOptions(r, env, m, deps) } },
  { re: /^passkey\/register\/verify$/, route: { method: 'POST', run: (r, env, m, deps) => handleRegisterVerify(r, env, m, deps) } },
  { re: /^passkeys$/, route: { method: 'GET', run: (_r, env, m) => handleListPasskeys(env, m) } },
  { re: /^passkeys\/remove$/, route: { method: 'POST', run: (r, env, m, deps) => handleRemovePasskey(r, env, m, deps) } },
  { re: /^audit$/, route: { method: 'GET', run: async (_r, env) => json({ ok: true, entries: await latestAudit(env.DB, 100) }) } },
  { re: /^files$/, route: { method: 'GET', run: (_r, env, _m, deps) => handleListFiles(env, deps) } },
  { re: /^files\/download$/, route: { method: 'GET', run: (r, env, m, deps) => handleDownloadFile(r, env, m, deps) } },
  { re: /^files\/upload\/start$/, route: { method: 'POST', run: (r, env, m, deps) => handleUploadStart(r, env, m, deps) } },
  { re: /^files\/upload\/part$/, route: { method: 'POST', types: ['application/octet-stream'], run: (r, env, m, deps) => handleUploadPart(r, env, m, deps) } },
  { re: /^files\/upload\/complete$/, route: { method: 'POST', run: (r, env, m, deps) => handleUploadComplete(r, env, m, deps) } },
  { re: /^files\/upload\/abort$/, route: { method: 'POST', run: (r, env, m, deps) => handleUploadAbort(r, env, m, deps) } },
  { re: /^files\/delete$/, route: { method: 'POST', run: (r, env, m, deps) => handleDeleteFile(r, env, m, deps) } },
  { re: /^links$/, route: { method: 'GET', run: async (_r, env) => json({ ok: true, stripeDashboardUrl: stripeDashboardHome(env.STRIPE_SECRET_KEY) }) } },
  { re: /^reports$/, route: { method: 'GET', run: (r, env, _m, deps) => handleListReports(r, env, deps) } },
  // C-21, the feedback loop (manage-feedback.ts): Elisa's decision on a change, her replies, and what has gone live.
  { re: /^reports\/(rpt_[A-Za-z0-9-]{1,80})\/decision$/, route: { method: 'POST', run: (r, env, m, deps, id) => handleDecision(r, id, env, m, deps) } },
  { re: /^reports\/(rpt_[A-Za-z0-9-]{1,80})\/reply$/, route: { method: 'POST', run: (r, env, m, deps, id) => handleReply(r, id, env, m, deps) } },
  // C-22, the report assistant (manage-assistant.ts): a short chat, a draft she can edit, then the usual filing path.
  { re: /^assistant\/chat$/, route: { method: 'POST', run: (r, env, m, deps) => handleAssistantChat(r, env, m, deps) } },
  { re: /^assistant\/draft$/, route: { method: 'POST', run: (r, env, m, deps) => handleAssistantDraft(r, env, m, deps) } },
  { re: /^assistant\/submit$/, route: { method: 'POST', run: (r, env, m, deps) => handleAssistantSubmit(r, env, m, deps) } },
  { re: /^changes$/, route: { method: 'GET', run: (_r, env, _m, deps) => handleChanges(env, deps) } },
  { re: /^orders$/, route: { method: 'GET', run: (r, env, _m, deps) => handleListOrders(r, env, deps) } },
  { re: /^orders\/([A-Za-z0-9_-]{1,255})$/, route: { method: 'GET', run: (_r, env, _m, deps, id) => handleOrderDetail(id, env, deps) } },
  { re: /^orders\/([A-Za-z0-9_-]{1,255})\/resend$/, route: { method: 'POST', run: (r, env, m, deps, id) => handleOrderResend(r, id, env, m, deps) } },
];

/** Every request below /api/manage/. */
export async function handleManage(request: Request, env: ManageEnv, deps: ManageDeps = {}): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (!path.startsWith(MANAGE_PREFIX)) return fail('not_found', MANAGE_TEXT.notFound, 404);
  const sub = path.slice(MANAGE_PREFIX.length).replace(/\/+$/, '');
  if (!(await adminConfig(env))) return notConfigured();

  if (sub === 'login') return handleLogin(request, env, deps);
  if (sub === 'verify') return handleVerify(request, env, deps);
  if (sub === 'logout') return handleLogout(request, env, deps);
  if (sub === 'passkey/login/options') return handleLoginOptions(request, env, deps);
  if (sub === 'passkey/login/verify') return handleLoginVerify(request, env, deps);

  const match = ROUTES.map(({ re, route }) => ({ m: re.exec(sub), route })).find((x) => x.m);
  const method = request.method.toUpperCase();
  if (!match) {
    const s = await requireSession(request, env, deps.now?.() ?? new Date());
    return s.ok ? fail('not_found', MANAGE_TEXT.notFound, 404) : s.response;
  }
  const { route, m } = match;
  if (method !== route.method) return fail('method', MANAGE_TEXT.method, 405, { allow: route.method });
  if (route.method === 'POST') {
    const guard = guardWrite(request, env, route.types);
    if (guard) return guard;
  }
  const s = await requireSession(request, env, deps.now?.() ?? new Date());
  if (!s.ok) return s.response;
  try {
    return await route.run(request, env, s.session.email, deps, m![1] ?? '');
  } catch (e) {
    console.log(JSON.stringify({ src: 'manage', outcome: 'error', path: sub, error: (e as Error).message }));
    return fail('server', MANAGE_TEXT.server, 500);
  }
}
