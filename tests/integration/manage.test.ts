// C-16: client administration over HTTP on the built Worker (mock stack): sign in with the code from the mock
// Resend inbox, upload a multi-part file, see it delivered to the next buyer, delete it to the trash, resend an
// order, and check that every /api/manage/ route refuses an unauthenticated request.
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { LISTING_FILES } from './support/stack';
import { FIXTURE_FILES } from './support/constants';
import { buy, downloadLinks, emailsTo, freshIp, isMock, mockIssues, skuOf, sql, stack, tokenOf, uniq } from './support/helpers';

const MiB = 1024 * 1024;
const COOKIE = '__Host-epm_manage';
const base = () => stack().main.url;
const admin = () => stack().adminEmails[0];

async function manage(path: string, o: { method?: string; body?: unknown; raw?: Uint8Array; cookie?: string; origin?: string | null; ip?: string } = {}) {
  const method = o.method ?? (o.body !== undefined || o.raw ? 'POST' : 'GET');
  const headers: Record<string, string> = { 'cf-connecting-ip': o.ip ?? freshIp() };
  if (method === 'POST' && o.origin !== null) headers.origin = o.origin ?? base();
  if (o.cookie) headers.cookie = `${COOKIE}=${o.cookie}`;
  if (o.raw) headers['content-type'] = 'application/octet-stream';
  else if (method === 'POST') headers['content-type'] = 'application/json';
  return fetch(`${base()}/api/manage/${path}`, {
    method, headers, redirect: 'manual',
    body: o.raw ? (o.raw as BodyInit) : method === 'POST' ? JSON.stringify(o.body ?? {}) : undefined,
  });
}

/** The newest sign-in code mailed to `to` after `after` emails (waitUntil may deliver it just after the answer). */
async function codeFor(to: string, after: number): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const mails = await emailsTo(to, 'sign-in code');
    if (mails.length > after) return /sign-in code is (\d{6})/.exec(mails.at(-1)!.text)![1];
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('no sign-in code arrived');
}

async function signIn(email = admin()): Promise<string> {
  const before = (await emailsTo(email, 'sign-in code')).length;
  const ip = freshIp();
  const login = await manage('login', { body: { email, 'cf-turnstile-response': 'XXXX.DUMMY.TOKEN.XXXX' }, ip });
  expect(login.status).toBe(200);
  const code = await codeFor(email, before);
  const verify = await manage('verify', { body: { email, code }, ip });
  expect(verify.status).toBe(200);
  const setCookie = verify.headers.get('set-cookie') ?? '';
  for (const attr of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']) expect(setCookie).toContain(attr);
  return new RegExp(`${COOKIE}=([^;]+)`).exec(setCookie)![1];
}

// One shared session for the file and order scenarios: sign-ins are rate limited (5 an hour per address).
let shared: string | undefined;
const session = async () => (shared ??= await signIn());

const bytes = (n: number, seed: number) => {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = (i * 13 + seed * 7) & 0xff;
  return b;
};

async function upload(cookie: string, bucket: string, key: string, parts: Uint8Array[], replace?: boolean) {
  const start = await manage('files/upload/start', { body: { bucket, key, contentType: '', ...(replace ? { replace } : {}) }, cookie });
  if (start.status !== 200) return start;
  const { uploadId } = await start.json() as { uploadId: string };
  const done = [];
  for (const [i, p] of parts.entries()) {
    const r = await manage(`files/upload/part?uploadId=${encodeURIComponent(uploadId)}&partNumber=${i + 1}`, { raw: p, cookie });
    if (r.status !== 200) return r;
    const j = await r.json() as { partNumber: number; etag: string };
    done.push({ partNumber: j.partNumber, etag: j.etag });
  }
  return manage('files/upload/complete', { body: { uploadId, parts: done }, cookie });
}

describe('client administration (/api/manage/)', () => {
  it('refuses an unauthenticated request to every route', async () => {
    const routes: [string, string][] = [
      ['GET', 'session'], ['GET', 'audit'], ['GET', 'files'], ['GET', 'files/download?bucket=deliverables&key=products%2Fx%2Fa.pdf'],
      ['POST', 'files/upload/start'], ['POST', 'files/upload/part?uploadId=x&partNumber=1'], ['POST', 'files/upload/complete'],
      ['POST', 'files/upload/abort'], ['POST', 'files/delete'], ['GET', 'orders'], ['GET', 'orders/ord_x'], ['POST', 'orders/ord_x/resend'],
      ['GET', 'reports'], ['GET', 'links'],
    ];
    for (const [method, path] of routes) {
      const res = path.startsWith('files/upload/part')
        ? await manage(path, { raw: new Uint8Array(4) })
        : await manage(path, { method, body: method === 'POST' ? {} : undefined });
      expect(res.status, `${method} ${path}`).toBe(401);
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
    // A foreign Origin is refused before anything else (CSRF), as is a form post.
    expect((await manage('login', { body: { email: admin() }, origin: 'https://evil.example' })).status).toBe(403);
    const form = await fetch(`${base()}/api/manage/login`, { method: 'POST', headers: { origin: base(), 'content-type': 'text/plain' }, body: 'email=x' });
    expect(form.status).toBe(415);
  });

  it('sign in with the emailed code; an unknown address gets the same answer and no email', async () => {
    if (!isMock()) return;
    const stranger = `${uniq('nobody')}@school.test`;
    const a = await manage('login', { body: { email: admin(), 'cf-turnstile-response': 'XXXX.DUMMY.TOKEN.XXXX' } });
    const b = await manage('login', { body: { email: stranger, 'cf-turnstile-response': 'XXXX.DUMMY.TOKEN.XXXX' } });
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(await a.json()).toEqual(await b.json());
    await new Promise((r) => setTimeout(r, 300));
    expect(await emailsTo(stranger)).toHaveLength(0);
    const cookie = await signIn();
    const me = await manage('session', { cookie });
    expect(await me.json()).toEqual({ ok: true, email: admin() });
    // Single use: the code that just worked does not work twice.
    const mails = await emailsTo(admin(), 'sign-in code');
    const used = /sign-in code is (\d{6})/.exec(mails.at(-1)!.text)![1];
    expect((await manage('verify', { body: { email: admin(), code: used } })).status).toBe(401);
    // Logout ends it.
    expect((await manage('logout', { body: {}, cookie })).status).toBe(200);
    expect((await manage('session', { cookie })).status).toBe(401);
  });

  it('upload 12 MiB in three parts, see it listed, a buyer gets it; an explicit-list product is unchanged; delete moves it to the trash', async () => {
    if (!isMock()) return;
    const cookie = await session();
    const sku = stack().listingSkus.find((s) => stack().skus.find((x) => x.sku === s)!.kind === 'package')!;
    expect(sku).toBeTruthy();
    const name = `Extra ${uniq('')} Rehearsal Tracks.zip`;
    const key = `products/${sku}/${name}`;
    const parts = [bytes(5 * MiB, 1), bytes(5 * MiB, 2), bytes(2 * MiB, 3)];
    const done = await upload(cookie, 'deliverables', key, parts);
    expect(done.status).toBe(200);
    expect((await done.json() as any).file).toMatchObject({ key, size: 12 * MiB });

    // Listed, and a second upload of the same name is refused without replace.
    const list = await (await manage('files', { cookie })).json() as any;
    const prod = list.deliverables.products.find((p: any) => p.sku === sku);
    expect(prod.deliveredFrom).toBe('bucket');
    expect(prod.files.map((f: any) => f.name)).toEqual([...LISTING_FILES.slice(0, 1), name, ...LISTING_FILES.slice(1)]);
    expect((await manage('files/upload/start', { body: { bucket: 'deliverables', key }, cookie })).status).toBe(409);

    // The next buyer gets it, with the right bytes, and the owner email names it.
    const b = await buy({ sku });
    expect(b.webhook.status).toBe(200);
    const links = downloadLinks(b.buyerEmail!);
    expect(links.map((l) => l.label).filter((l) => !l.startsWith('EP-'))).toEqual(['Script.pdf', name, '01 Overture.mp3']);
    const link = links.find((l) => l.label === name)!;
    const got = Buffer.from(await (await fetch(link.url)).arrayBuffer());
    expect(got.length).toBe(12 * MiB);
    expect(got.equals(Buffer.concat(parts.map((p) => Buffer.from(p))))).toBe(true);
    expect(b.ownerEmail!.text).toContain(`Files sent: Script.pdf, ${name}, 01 Overture.mp3`);

    // An explicit-list product (the first package) ignores a new upload in its folder.
    const explicitSku = skuOf('package').sku;
    expect(stack().listingSkus).not.toContain(explicitSku);
    expect((await upload(cookie, 'deliverables', `products/${explicitSku}/Not Listed.pdf`, [new TextEncoder().encode('%PDF x')])).status).toBe(200);
    const e = await buy({ sku: explicitSku });
    expect(downloadLinks(e.buyerEmail!).map((l) => l.label).filter((l) => !l.startsWith('EP-'))).toEqual(FIXTURE_FILES.map((f) => f.split('/').pop()));

    // Delete: moved to the trash, gone from the listing and from delivery (the earlier link stops working).
    const del = await manage('files/delete', { body: { bucket: 'deliverables', key }, cookie });
    expect(del.status).toBe(200);
    const { trashKey } = await del.json() as { trashKey: string };
    expect(trashKey).toMatch(new RegExp(`^trash/[^/]+/products/${sku}/`));
    const after = await (await manage('files', { cookie })).json() as any;
    expect(after.deliverables.products.find((p: any) => p.sku === sku).files.map((f: any) => f.name)).not.toContain(name);
    expect(after.deliverables.trash.some((t: any) => t.key === trashKey && t.originalKey === key && t.size === 12 * MiB)).toBe(true);
    expect((await fetch(link.url)).status).toBe(403);
    const later = await buy({ sku });
    expect(downloadLinks(later.buyerEmail!).map((l) => l.label)).not.toContain(name);

    // Audited with the admin's address.
    const audit = await (await manage('audit', { cookie })).json() as any;
    const actions = audit.entries.filter((x: any) => x.email === admin()).map((x: any) => x.action);
    for (const a of ['sign-in', 'upload', 'delete']) expect(actions).toContain(a);
    expect(sql("SELECT COUNT(*) AS n FROM admin_audit WHERE action = 'delete' AND detail LIKE ?", `%${name}%`)[0].n).toBe(1);
  });

  it('an order resend from the Orders API emails fresh links; a refunded order is refused', async () => {
    if (!isMock()) return;
    const cookie = await session();
    const sku = stack().listingSkus[0];
    const b = await buy({ sku });
    const list = await (await manage(`orders?q=${encodeURIComponent(b.email)}`, { cookie })).json() as any;
    expect(list.orders.map((o: any) => o.id)).toEqual([b.order.id]);
    expect(list.orders[0]).toMatchObject({ status: 'fulfilled', canResend: true });
    expect(list.orders[0].stripeDashboardUrl).toMatch(/^https:\/\/dashboard\.stripe\.com\/test\/payments\/pi_/);
    const detail = await (await manage(`orders/${b.order.id}`, { cookie })).json() as any;
    expect(detail.order.steps.map((s: any) => s.step)).toEqual(expect.arrayContaining(['buyer-email', 'owner-email']));

    const before = (await emailsTo(b.email)).length;
    const res = await manage(`orders/${b.order.id}/resend`, { body: {}, cookie });
    expect(res.status).toBe(200);
    const mails = await emailsTo(b.email);
    expect(mails).toHaveLength(before + 1);
    const links = downloadLinks(mails.at(-1)!);
    expect(links.map((l) => l.label).filter((l) => !l.startsWith('EP-'))).toEqual([...LISTING_FILES]);
    expect((await fetch(links[0].url)).status).toBe(200);
    expect(tokenOf(links[0].url)).toBeTruthy();

    // To a corrected address.
    const other = `${uniq('fixed')}@school.test`;
    expect((await manage(`orders/${b.order.id}/resend`, { body: { to: other }, cookie })).status).toBe(200);
    expect(await emailsTo(other)).toHaveLength(1);

    // Refunded: 409 and nothing sent.
    const { postWebhook, makeEvent } = await import('./support/helpers');
    await postWebhook(makeEvent('charge.refunded', { id: 'ch_x', object: 'charge', payment_intent: b.order.stripe_payment_intent_id, amount: b.order.amount_total, amount_refunded: b.order.amount_total, refunded: true }));
    const refused = await manage(`orders/${b.order.id}/resend`, { body: {}, cookie });
    expect(refused.status).toBe(409);
    expect((await refused.json() as any).error).toBe('not_paid');
  });

  it('Support Tracker lists a report from the form (a screenshot is a yes, never a key); the Home link is the test dashboard', async () => {
    if (!isMock()) return;
    const cookie = await session();
    const message = uniq('Elisa report ');
    const fd = new FormData();
    for (const [k, v] of Object.entries({ type: 'broken', message, page: '/musicals', name: 'Elisa', viewport: '390x844', 'cf-turnstile-response': 'XXXX.DUMMY.TOKEN.XXXX' })) fd.set(k, v);
    fd.set('screenshot', new Blob([new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('fake png body')]))], { type: 'image/png' }), 'Phone.png');
    const sent = await fetch(`${base()}/api/report`, { method: 'POST', redirect: 'manual', headers: { 'cf-connecting-ip': freshIp(), origin: base() }, body: fd });
    expect(sent.status).toBe(200);
    const key = sql('SELECT screenshot_key FROM reports WHERE message = ?', message)[0].screenshot_key as string;
    expect(key).toMatch(/^reports\//);

    const res = await manage('reports', { cookie });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(key);
    expect(text).not.toContain('reports/');
    const body = JSON.parse(text) as { reports: { message: string; hasScreenshot: boolean; type: string; page: string }[] };
    expect(body.reports[0]).toMatchObject({ message, hasScreenshot: true, type: 'broken', page: '/musicals' });

    const links = await (await manage('links', { cookie })).json() as { stripeDashboardUrl: string };
    expect(links.stripeDashboardUrl).toBe('https://dashboard.stripe.com/test/');
  });

  it('C-21: a signed-in report records the reporter; the signed GitHub webhook emails her once, from Claude', async () => {
    if (!isMock()) return;
    const cookie = await session();
    const message = uniq('Feedback loop report ');
    const fd = new FormData();
    for (const [k, v] of Object.entries({ type: 'design', message, page: '/musicals', 'cf-turnstile-response': 'XXXX.DUMMY.TOKEN.XXXX' })) fd.set(k, v);
    const sent = await fetch(`${base()}/api/report`, { method: 'POST', redirect: 'manual', headers: { 'cf-connecting-ip': freshIp(), origin: base(), cookie: `${COOKIE}=${cookie}` }, body: fd });
    expect(sent.status).toBe(200);
    const j = await sent.json() as { id: string; reference: string; tracked: boolean };
    expect(j.tracked).toBe(true);
    const issue = (await mockIssues()).find((i) => i.body.includes(message))!;
    expect(issue.body.split('\n')[0]).toBe(`<!-- epmusic-report {"id":"${j.id}","reporter":"${admin()}"} -->`);
    expect(issue.labels).toEqual(['from-elisa', 'design', 'status:received']);
    expect(j.reference).toBe(`#${issue.number}`);
    const receipt = await emailsTo(admin(), `Your report #${issue.number} has arrived`);
    expect(receipt).toHaveLength(1);
    expect(receipt[0]!.from).toBe('"Claude, the EPmusic website assistant (AI)" <orders@epmusic.test>');

    // The reports list reads the issue back from GitHub (mocked): status in plain words, no GitHub address.
    const list = await (await manage('reports', { cookie })).json() as any;
    expect(list.github).toBe('ok');
    expect(list.reports.find((r: any) => r.id === j.id)).toMatchObject({ reference: `#${issue.number}`, status: 'received', issueUrl: null, canReply: true });
    expect(JSON.stringify(list)).not.toContain('github.com');

    // GitHub says the issue now has a question for her.
    const payload = JSON.stringify({
      action: 'labeled', label: { name: 'status:needs-info' }, repository: { full_name: 'rdaswav/epmusic' },
      issue: { number: issue.number, state: 'open', body: issue.body, labels: [...issue.labels, 'status:needs-info'].map((name) => ({ name })) },
    });
    const hook = (o: { sig?: string; delivery?: string } = {}) => fetch(`${base()}/api/github-webhook`, {
      method: 'POST', redirect: 'manual', body: payload,
      headers: {
        'content-type': 'application/json', 'x-github-event': 'issues', 'x-github-delivery': o.delivery ?? 'integration-delivery-1',
        'x-hub-signature-256': o.sig ?? `sha256=${createHmac('sha256', stack().secrets.githubWebhook).update(payload).digest('hex')}`,
      },
    });
    expect((await hook({ sig: `sha256=${'0'.repeat(64)}` })).status).toBe(401);
    expect((await hook()).status).toBe(200);
    expect((await hook()).status).toBe(200); // the same delivery again: nothing more
    const questions = await emailsTo(admin(), `A question about your report #${issue.number}`);
    expect(questions).toHaveLength(1);
    expect(questions[0]!.text).toContain('this is Claude, the AI assistant');
    expect(questions[0]!.text).toContain(`${base()}/manage/#reports`);
    expect(sql("SELECT detail FROM admin_audit WHERE action = 'status-email' AND detail LIKE ?", `delivery integration-delivery-1 #${issue.number} %`)).toHaveLength(1);
  });

  it('a song sample goes to the public samples bucket, with its public address', async () => {
    if (!isMock()) return;
    const cookie = await session();
    const key = `the-prize/${uniq('Song ')} (Sample).mp3`;
    const res = await upload(cookie, 'samples', key, [new TextEncoder().encode('ID3\u0004 sample audio')]);
    expect(res.status).toBe(200);
    const list = await (await manage('files', { cookie })).json() as any;
    const folder = list.samples.folders.find((g: any) => g.folder === 'the-prize');
    const file = folder.files.find((f: any) => f.key === key);
    expect(file.url).toBe(`https://pub-16b9d50d6d1043efb84af75044c791e2.r2.dev/the-prize/${encodeURIComponent(key.split('/')[1]).replace(/[()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`);
    // Not audio: refused.
    expect((await upload(cookie, 'samples', 'the-prize/Fake.mp3', [new TextEncoder().encode('<html>')])).status).toBe(415);
  });
});
