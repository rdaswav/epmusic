import { test, expect, type APIRequestContext, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// A-20: the unlisted /manage/ page. Every /api/manage/* call is answered by a mock installed with Playwright
// route interception, so no request reaches the Worker, Resend, GitHub, Stripe or R2. Turnstile's script is stubbed,
// as in report.spec.ts. Shapes and messages follow deliverables/H-manage-api.md.
const EMAIL = 'elisa@example.com';
const MB = 1024 * 1024;
const WIDTHS = [390, 1280];
const CODE_SENT = 'If this address is allowed to sign in, a six-digit code is on its way. It works for 10 minutes.';
const SIGNED_IN = 'You are signed in.';
const TOO_MANY = 'Too many attempts. Please wait a while and try again.';
const NOT_AVAILABLE = 'Sign-in is not available right now.';
const SIGNED_OUT_MSG = 'Please sign in again.';
const UPLOADED = 'Uploaded.';
const REPLACED = 'Replaced. The old version is in the trash.';
const EXISTS = 'A file with this name already exists. Choose Replace to overwrite it.';
const TRASHED = 'Moved to the trash.';
const RESENT = 'New download links were emailed.';
const NOT_PAID = 'Links can only be sent for a paid order. This order is refunded, failed or not paid yet.';
const SEND_FAILED = 'The email could not be sent. The links are below so you can send them yourself.';

type Handler = (route: Route, url: URL) => Promise<void> | void;

test.beforeEach(async ({ page }) => {
  await page.route('https://challenges.cloudflare.com/**', (r) => r.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
});

function reply(route: Route, status: number, body: unknown, headers: Record<string, string> = {}) {
  return route.fulfill({ status, contentType: 'application/json', headers: { 'cache-control': 'no-store', ...headers }, body: JSON.stringify(body) });
}

/** Routes every /api/manage/* request by "METHOD path" (path without the prefix). Unknown routes answer 404. */
async function mockApi(page: Page, handlers: Record<string, Handler>) {
  await page.route('**/api/manage/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const key = `${req.method()} ${url.pathname.replace('/api/manage/', '')}`;
    const handler = handlers[key];
    if (!handler) return reply(route, 404, { ok: false, error: 'not_found', message: 'Not found.' });
    await handler(route, url);
  });
}

const session = (email = EMAIL): Handler => (r) => reply(r, 200, { ok: true, email });
const signedOut: Handler = (r) => reply(r, 401, { ok: false, error: 'unauthenticated', message: SIGNED_OUT_MSG });

const LIMITS = {
  minPartSize: 5 * MB, maxPartSize: 50 * MB, recommendedPartSize: 10 * MB, maxFileSize: 500 * MB, maxParts: 100, maxNameLength: 200,
  extensions: {
    deliverables: ['pdf', 'docx', 'doc', 'zip', 'mp3', 'm4a', 'mp4', 'mov', 'png', 'jpg', 'jpeg', 'webp', 'txt'],
    perusal: ['pdf'],
    samples: ['mp3', 'm4a', 'wav'],
  },
};
const THE_PRIZE = 'the-prize-complete-musical-package';
const LONG_NAME = 'The Prize - Rehearsal Notes with a Very Long Name That Keeps Going For A While.pdf';
const LISTING = {
  ok: true,
  limits: LIMITS,
  deliverables: {
    products: [
      {
        sku: THE_PRIZE, name: 'The Prize - Musical Package', kind: 'package', takesFiles: true, deliveredFrom: 'bucket', contentFiles: [],
        files: [
          { key: `products/${THE_PRIZE}/The Prize - Script.pdf`, name: 'The Prize - Script.pdf', size: 1.2 * MB, uploaded: '2026-11-20T01:00:00Z' },
          { key: `products/${THE_PRIZE}/${LONG_NAME}`, name: LONG_NAME, size: 3 * MB, uploaded: '2026-11-21T01:00:00Z' },
        ],
      },
      {
        sku: 'additional-performing-rights-licence', name: 'Additional Performing Rights Licence', kind: 'licence', takesFiles: false,
        deliveredFrom: 'none', contentFiles: [], files: [],
      },
    ],
    perusal: [{
      sku: 'perusal-scripts-1', name: 'Perusal Scripts',
      files: [
        { key: 'products/perusal-scripts-1/The Talent Show - Perusal Script.pdf', name: 'The Talent Show - Perusal Script.pdf', size: 900000, uploaded: '2026-11-19T01:00:00Z', musical: { slug: 'the-talent-show', title: 'The Talent Show' } },
        { key: 'products/perusal-scripts-1/Spare.pdf', name: 'Spare.pdf', size: 1000, uploaded: '2026-11-19T01:00:00Z', musical: null },
      ],
      unmapped: ['Spare.pdf'],
      missing: [{ musical: 'the-prize', title: 'The Prize', file: 'The Prize - Perusal.pdf' }],
    }],
    trash: [],
  },
  samples: {
    publicBase: 'https://pub-example.r2.dev/',
    folders: [{
      folder: 'the-prize',
      files: [{ key: 'the-prize/Song 1.mp3', name: 'Song 1.mp3', size: 3 * MB, uploaded: '2026-11-18T01:00:00Z', url: 'https://pub-example.r2.dev/the-prize/Song%201.mp3' }],
    }],
    trash: [],
  },
};

const AUDIT = {
  ok: true,
  entries: [
    { id: 2, at: '2026-11-21T01:00:00Z', email: EMAIL, action: 'upload', detail: 'deliverables:products/x (1 bytes)' },
    { id: 1, at: '2026-11-20T01:00:00Z', email: EMAIL, action: 'sign-in', detail: '' },
  ],
};

const STEPS = [
  { step: 'licence-pdf', completedAt: '2026-11-26T03:01:00Z' },
  { step: 'download-links', completedAt: '2026-11-26T03:01:01Z' },
  { step: 'buyer-email', completedAt: '2026-11-26T03:01:02Z' },
];
interface OrderFixture {
  id: string; created: string; status: string; customerEmail: string; school: string; productNames: string[]; amount: number; currency: string;
  licenceNumber: string | null; perusalMusical: { slug: string; title: string } | null; steps: { step: string; completedAt: string }[];
  stripeDashboardUrl: string | null; canResend: boolean;
}
const ORDER_A: OrderFixture = {
  id: 'ord_1', created: '2026-11-26T03:00:00Z', status: 'fulfilled', customerEmail: 'buyer@riverside.example', school: 'Riverside Primary',
  productNames: ['The Prize - Musical Package', 'Additional Performing Rights Licence'], amount: 28500, currency: 'aud',
  licenceNumber: 'EP-2026-0001', perusalMusical: null, steps: STEPS, stripeDashboardUrl: 'https://dashboard.stripe.com/test/payments/pi_1', canResend: true,
};
const ORDER_B: OrderFixture = {
  id: 'ord_2', created: '2026-11-25T03:00:00Z', status: 'refunded', customerEmail: 'refund@example.com', school: '',
  productNames: ['The Talent Show - Perusal Script'], amount: 2000, currency: 'aud', licenceNumber: null, perusalMusical: { slug: 'the-talent-show', title: 'The Talent Show' },
  steps: [], stripeDashboardUrl: null, canResend: true,
};
const ORDER_DETAIL = (o: OrderFixture) => ({
  ...o, updated: o.created, performances: 2, performanceDetails: null, existingLicenceNumber: null,
  items: [{ sku: THE_PRIZE, name: 'The Prize - Musical Package', kind: 'package', quantity: 1, unitAmount: 28500 }],
  licences: o.licenceNumber ? [{ licenceNumber: o.licenceNumber, musical: 'The Prize', school: 'Riverside Primary', performances: 2, issuedAt: o.created, expiresAt: null, amends: null }] : [],
});

/** The signed-in views need these; each test may replace one. */
function signedInHandlers(extra: Record<string, Handler> = {}): Record<string, Handler> {
  return {
    'GET session': session(),
    'GET files': (r) => reply(r, 200, LISTING),
    'GET audit': (r) => reply(r, 200, AUDIT),
    'GET orders': (r, url) => {
      if (url.searchParams.get('cursor') === 'cur1') return reply(r, 200, { ok: true, nextCursor: null, orders: [ORDER_B] });
      return reply(r, 200, { ok: true, nextCursor: 'cur1', orders: [ORDER_A] });
    },
    'GET orders/ord_1': (r) => reply(r, 200, { ok: true, order: ORDER_DETAIL(ORDER_A) }),
    'GET orders/ord_2': (r) => reply(r, 200, { ok: true, order: ORDER_DETAIL(ORDER_B) }),
    ...extra,
  };
}

/** Signed in and on the Home view (the page opens there after sign-in). */
async function signInHome(page: Page, handlers: Record<string, Handler> = {}) {
  await mockApi(page, signedInHandlers(handlers));
  await page.goto('/manage/');
  await expect(page.getByRole('link', { name: 'Files', exact: true })).toBeVisible();
}

/** Signed in and on the Files view, where most of the file tests start. */
async function signIn(page: Page, handlers: Record<string, Handler> = {}) {
  await signInHome(page, handlers);
  await page.getByRole('link', { name: 'Files', exact: true }).click();
  await expect(page.locator('#files')).toBeVisible();
}

test('the page renders with one h1, noindex, and the sign-in step first', async ({ page }) => {
  await mockApi(page, { 'GET session': signedOut });
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/manage/');
    await expect(page.locator('h1')).toHaveText('Manage files and orders');
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await expect(page.getByLabel('Email address', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send me a code' })).toBeVisible();
    await expect(page.locator('[data-zone="checking"]')).toBeHidden();
  }
});

test('sign-in: email, then the emailed six-digit code, then Files', async ({ page }) => {
  const logins: unknown[] = [];
  const verifies: unknown[] = [];
  await mockApi(page, {
    'GET session': signedOut,
    'POST login': async (r) => { logins.push(r.request().postDataJSON()); await reply(r, 200, { ok: true, message: CODE_SENT }); },
    'POST verify': async (r) => { verifies.push(r.request().postDataJSON()); await reply(r, 200, { ok: true, message: SIGNED_IN, email: EMAIL, expiresAt: '2026-11-27T12:00:00Z' }); },
    ...signedInHandlers({ 'GET session': signedOut }),
  });
  await page.goto('/manage/');
  await page.getByLabel('Email address', { exact: true }).fill(EMAIL);
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await expect(page.getByText(CODE_SENT)).toBeVisible();
  await expect(page.getByLabel('Six-digit code')).toBeFocused();
  expect(logins).toEqual([{ email: EMAIL, 'cf-turnstile-response': '' }]);

  await page.getByLabel('Six-digit code').fill('123 456');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Files', exact: true })).toBeVisible();
  await expect(page.getByText(EMAIL).first()).toBeVisible();
  expect(verifies).toEqual([{ email: EMAIL, code: '123 456', trust: false }]);
  // Nothing is kept in the browser: no code, no session value in storage.
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(stored).not.toContain('123 456');
});

test('a wrong code shows the API message and the new-code choice; a new code keeps the address', async ({ page }) => {
  await mockApi(page, {
    'GET session': signedOut,
    'POST login': (r) => reply(r, 200, { ok: true, message: CODE_SENT }),
    'POST verify': (r) => reply(r, 401, { ok: false, error: 'invalid_code', message: 'That code is not right or has expired. Please check it, or ask for a new code.' }),
  });
  await page.goto('/manage/');
  await page.getByLabel('Email address', { exact: true }).fill(EMAIL);
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await page.getByLabel('Six-digit code').fill('000000');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText('That code is not right or has expired. Please check it, or ask for a new code.')).toBeVisible();
  await page.getByRole('button', { name: 'Send me a new code' }).click();
  await expect(page.getByLabel('Email address', { exact: true })).toHaveValue(EMAIL);
});

test('a 429 and a 503 on sign-in show the API messages', async ({ page }) => {
  await mockApi(page, {
    'GET session': signedOut,
    'POST login': (r) => reply(r, 429, { ok: false, error: 'rate_limited', message: TOO_MANY }, { 'retry-after': '3600' }),
  });
  await page.goto('/manage/');
  await page.getByLabel('Email address', { exact: true }).fill(EMAIL);
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await expect(page.locator('[data-zone="signin-error"]')).toHaveText(TOO_MANY);

  await mockApi(page, {
    'GET session': signedOut,
    'POST login': (r) => reply(r, 503, { ok: false, error: 'not_configured', message: NOT_AVAILABLE }),
  });
  await page.goto('/manage/');
  await page.getByLabel('Email address', { exact: true }).fill(EMAIL);
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await expect(page.locator('[data-zone="signin-error"]')).toHaveText(NOT_AVAILABLE);
});

test('the files list shows each product, the perusal mapping, and song samples grouped by musical with a player', async ({ page }) => {
  await signIn(page);
  const product = page.getByRole('region', { name: 'The Prize - Musical Package' });
  await expect(product.getByText('The Prize - Script.pdf')).toBeVisible();
  await expect(product.getByText('1.2 MB')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Additional Performing Rights Licence' }).getByText('Files for this product are not added here.')).toBeVisible();

  const perusal = page.getByRole('region', { name: 'Perusal scripts' });
  await expect(perusal.getByText('Shown on the buy page for The Talent Show')).toBeVisible();
  await expect(perusal.getByText('Not shown yet: pick a musical in the editor')).toBeVisible();
  await expect(perusal.getByText('The buy page expects The Prize - Perusal.pdf for The Prize. It is not in this folder yet.')).toBeVisible();

  const samples = page.locator('[data-zone="samples"]');
  // The folder shows the musical's title (from the perusal mapping), not the folder slug.
  await expect(samples.getByRole('heading', { name: 'The Prize', level: 4 })).toBeVisible();
  await expect(samples.locator('audio[src="https://pub-example.r2.dev/the-prize/Song%201.mp3"]')).toHaveCount(1);
  await expect(samples.locator('audio')).toHaveAttribute('controls', '');
});

test('a 25 MB file goes up in 10 MiB parts, one at a time, in order, then completes', async ({ page }) => {
  const starts: any[] = [];
  const parts: { partNumber: string | null; size: number }[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  let completed: any = null;
  await signIn(page, {
    'POST files/upload/start': async (r) => {
      starts.push(r.request().postDataJSON());
      await reply(r, 200, { ok: true, uploadId: 'up_1', bucket: 'deliverables', key: starts[0].key, contentType: 'application/pdf', replacing: false, partSize: 10 * MB, ...LIMITS });
    },
    'POST files/upload/part': async (r, url) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      const body = r.request().postDataBuffer() ?? Buffer.alloc(0);
      parts.push({ partNumber: url.searchParams.get('partNumber'), size: body.length });
      expect(url.searchParams.get('uploadId')).toBe('up_1');
      expect(r.request().headers()['content-type']).toBe('application/octet-stream');
      // Hold each part briefly so an overlapping second part would show up as a higher in-flight count.
      await new Promise((resolve) => setTimeout(resolve, 120));
      inFlight--;
      const n = Number(url.searchParams.get('partNumber'));
      await reply(r, 200, { ok: true, partNumber: n, etag: `etag-${n}`, size: body.length });
    },
    'POST files/upload/complete': async (r) => {
      completed = r.request().postDataJSON();
      await reply(r, 200, { ok: true, message: UPLOADED, replaced: false, trashKey: null, file: { bucket: 'deliverables', key: starts[0].key, name: 'Big.pdf', size: 25 * MB, uploaded: '2026-11-27T01:00:00Z' } });
    },
  });
  await page.getByRole('region', { name: 'The Prize - Musical Package' }).getByRole('button', { name: 'Add a file' }).click();
  await page.getByLabel('Choose a file').setInputFiles({ name: 'Big.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(25 * MB, 7) });
  await expect(page.locator('[data-zone="chosen"]')).toContainText('Big.pdf');
  await page.getByRole('button', { name: 'Upload file' }).click();
  await expect(page.locator('[data-zone="app-message"]')).toHaveText(UPLOADED);

  expect(starts).toHaveLength(1);
  expect(starts[0]).toMatchObject({ bucket: 'deliverables', key: `products/${THE_PRIZE}/Big.pdf`, size: 25 * MB, replace: false });
  expect(parts.map((p) => p.partNumber)).toEqual(['1', '2', '3']);
  expect(parts.map((p) => p.size)).toEqual([10 * MB, 10 * MB, 5 * MB]);
  expect(maxInFlight).toBe(1);
  expect(completed.uploadId).toBe('up_1');
  expect(completed.parts).toEqual([{ partNumber: 1, etag: 'etag-1' }, { partNumber: 2, etag: 'etag-2' }, { partNumber: 3, etag: 'etag-3' }]);
});

test('a failed part is sent again with the same number, up to three times', async ({ page }) => {
  const attempts: string[] = [];
  let failures = 2;
  await signIn(page, {
    'POST files/upload/start': (r) => reply(r, 200, { ok: true, uploadId: 'up_r', bucket: 'deliverables', key: 'k', contentType: 'application/pdf', replacing: false, partSize: 10 * MB }),
    'POST files/upload/part': async (r, url) => {
      attempts.push(url.searchParams.get('partNumber') ?? '');
      if (url.searchParams.get('partNumber') === '1' && failures-- > 0) return reply(r, 500, { ok: false, error: 'server', message: 'Something went wrong. Please try again.' });
      await reply(r, 200, { ok: true, partNumber: 1, etag: 'e1', size: 1 });
    },
    'POST files/upload/complete': (r) => reply(r, 200, { ok: true, message: UPLOADED, replaced: false, trashKey: null, file: {} }),
    'POST files/upload/abort': (r) => reply(r, 200, { ok: true, message: 'Upload cancelled.' }),
  });
  await page.getByRole('region', { name: 'The Prize - Musical Package' }).getByRole('button', { name: 'Add a file' }).click();
  await page.getByLabel('Choose a file').setInputFiles({ name: 'Small.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(1024, 1) });
  await page.getByRole('button', { name: 'Upload file' }).click();
  await expect(page.locator('[data-zone="app-message"]')).toHaveText(UPLOADED, { timeout: 15000 });
  expect(attempts).toEqual(['1', '1', '1']);
});

test('a file that is the wrong type or too large is refused before anything is sent', async ({ page }) => {
  let starts = 0;
  await signIn(page, {
    'POST files/upload/start': (r) => { starts++; return reply(r, 200, { ok: true }); },
  });
  await page.getByRole('region', { name: 'The Prize - Musical Package' }).getByRole('button', { name: 'Add a file' }).click();
  await page.getByLabel('Choose a file').setInputFiles({ name: 'Program.exe', mimeType: 'application/octet-stream', buffer: Buffer.alloc(10) });
  await expect(page.locator('[data-zone="upload-error"]')).toContainText('That type of file cannot go in this folder.');
  await expect(page.getByRole('button', { name: 'Upload file' })).toBeDisabled();
  await page.getByLabel('Choose a file').setInputFiles({ name: 'Empty.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(0) });
  await expect(page.locator('[data-zone="upload-error"]')).toHaveText('That file is empty.');
  expect(starts).toBe(0);
});

test('a file over 500 MB is refused in the browser, without sending any bytes', async ({ page }) => {
  let starts = 0;
  await signIn(page, { 'POST files/upload/start': (r) => { starts++; return reply(r, 200, { ok: true }); } });
  await page.getByRole('region', { name: 'The Prize - Musical Package' }).getByRole('button', { name: 'Add a file' }).click();
  // A sparse 501 MB object is enough: the check reads only the size.
  await page.getByLabel('Choose a file').evaluate((input: HTMLInputElement) => {
    const big = new File([new Uint8Array(0)], 'Huge.pdf', { type: 'application/pdf' });
    Object.defineProperty(big, 'size', { value: 501 * 1024 * 1024 });
    const dt = new DataTransfer();
    dt.items.add(big);
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(page.locator('[data-zone="upload-error"]')).toHaveText('That file is larger than 500 MB, so it cannot be uploaded.');
  await expect(page.getByRole('button', { name: 'Upload file' })).toBeDisabled();
  expect(starts).toBe(0);
});

test('a name that exists asks "Replace the existing file?" and only then sends replace: true', async ({ page }) => {
  const starts: any[] = [];
  await signIn(page, {
    'POST files/upload/start': async (r) => {
      starts.push(r.request().postDataJSON());
      if (starts.length === 1) {
        return reply(r, 409, { ok: false, error: 'exists', message: EXISTS, existing: { size: 1, uploaded: '2026-11-20T01:00:00Z' } });
      }
      await reply(r, 200, { ok: true, uploadId: 'up_x', bucket: 'deliverables', key: 'k', contentType: 'application/pdf', replacing: true, partSize: 10 * MB });
    },
    'POST files/upload/part': (r) => reply(r, 200, { ok: true, partNumber: 1, etag: 'e', size: 1 }),
    'POST files/upload/complete': (r) => reply(r, 200, { ok: true, message: REPLACED, replaced: true, trashKey: 'trash/x', file: {} }),
  });
  await page.getByRole('region', { name: 'The Prize - Musical Package' }).getByRole('button', { name: 'Add a file' }).click();
  await page.getByLabel('Choose a file').setInputFiles({ name: 'The Prize - Script.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(1000, 2) });
  await page.getByRole('button', { name: 'Upload file' }).click();
  await expect(page.getByText('Replace the existing file?')).toBeVisible();
  expect(starts).toHaveLength(1);
  expect(starts[0].replace).toBe(false);
  await page.getByRole('button', { name: 'Replace it' }).click();
  await expect(page.locator('[data-zone="app-message"]')).toHaveText(REPLACED);
  expect(starts).toHaveLength(2);
  expect(starts[1].replace).toBe(true);
});

test('choosing to keep the old file sends nothing more', async ({ page }) => {
  const starts: any[] = [];
  let parts = 0;
  await signIn(page, {
    'POST files/upload/start': (r) => {
      starts.push(r.request().postDataJSON());
      return reply(r, 409, { ok: false, error: 'exists', message: EXISTS, existing: { size: 1, uploaded: '2026-11-20T01:00:00Z' } });
    },
    'POST files/upload/part': (r) => { parts++; return reply(r, 200, { ok: true }); },
  });
  await page.getByRole('region', { name: 'The Prize - Musical Package' }).getByRole('button', { name: 'Add a file' }).click();
  await page.getByLabel('Choose a file').setInputFiles({ name: 'The Prize - Script.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(1000, 2) });
  await page.getByRole('button', { name: 'Upload file' }).click();
  await page.getByRole('button', { name: 'Keep the old file' }).click();
  await expect(page.getByText('Replace the existing file?')).toBeHidden();
  expect(starts).toHaveLength(1);
  expect(starts[0].replace).toBe(false);
  expect(parts).toBe(0);
});

test('delete asks first, says it can be restored, and only then sends the delete', async ({ page }) => {
  const deletes: any[] = [];
  await signIn(page, {
    'POST files/delete': (r) => { deletes.push(r.request().postDataJSON()); return reply(r, 200, { ok: true, message: TRASHED, trashKey: 'trash/x' }); },
  });
  const product = page.getByRole('region', { name: 'The Prize - Musical Package' });
  await product.locator('li', { hasText: 'The Prize - Script.pdf' }).getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('Delete this file?')).toBeVisible();
  await expect(page.getByText('the site administrator can restore it', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Keep the file' }).click();
  expect(deletes).toHaveLength(0);

  await product.locator('li', { hasText: 'The Prize - Script.pdf' }).getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('button', { name: 'Delete the file' }).click();
  await expect(page.locator('[data-zone="app-message"]')).toHaveText(TRASHED);
  expect(deletes).toEqual([{ bucket: 'deliverables', key: `products/${THE_PRIZE}/The Prize - Script.pdf` }]);
});

test('recent changes is collapsed and lists who, what and when in plain words', async ({ page }) => {
  await signIn(page);
  const recent = page.locator('details[data-zone="recent"]');
  await expect(recent).not.toHaveAttribute('open', '');
  await recent.locator('summary').click();
  await expect(recent.getByText('Added a file: elisa@example.com, 21 Nov 2026')).toBeVisible();
  await expect(recent.getByText('Signed in: elisa@example.com, 20 Nov 2026')).toBeVisible();
});

test('orders: the list, a status filter, a search and load more', async ({ page }) => {
  const queries: string[] = [];
  await signIn(page, {
    'GET orders': (r, url) => {
      queries.push(url.search);
      if (url.searchParams.get('cursor') === 'cur1') return reply(r, 200, { ok: true, nextCursor: null, orders: [ORDER_B] });
      return reply(r, 200, { ok: true, nextCursor: 'cur1', orders: [ORDER_A] });
    },
  });
  await page.getByRole('link', { name: 'Orders', exact: true }).click();
  await expect(page.locator('#orders')).toBeVisible();
  await expect(page.getByText('Riverside Primary')).toBeVisible();
  await expect(page.getByText('$285.00')).toBeVisible();
  await expect(page.getByText('EP-2026-0001')).toBeVisible();
  await expect(page.locator('dd', { hasText: /^Completed$/ })).toBeVisible();

  await page.getByLabel('Status').selectOption('paid');
  await expect.poll(() => queries.at(-1)).toBe('?status=paid&limit=25');
  await page.getByLabel('Search by email, school or licence number').fill('  riverside ');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect.poll(() => queries.at(-1)).toBe('?status=paid&q=riverside&limit=25');

  await page.getByRole('button', { name: 'Load more orders' }).click();
  await expect(page.locator('dd', { hasText: /^Refunded$/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Load more orders' })).toBeHidden();
  await expect(page.getByText('Riverside Primary')).toBeVisible();
});

test('an order opens its details: items, what was emailed, and a Stripe link in a new tab', async ({ page }) => {
  await signIn(page);
  await page.getByRole('link', { name: 'Orders', exact: true }).click();
  const card = page.locator('#mg-order-ord_1');
  await card.getByRole('button', { name: 'Show details' }).click();
  await expect(card.getByText('Items')).toBeVisible();
  await expect(card.getByText('Email with download links sent to the buyer · Done on 26 Nov 2026')).toBeVisible();
  const stripe = card.getByRole('link', { name: /Open in Stripe/ });
  await expect(stripe).toHaveAttribute('target', '_blank');
  await expect(stripe).toHaveAttribute('rel', /noopener/);
  await expect(card.getByRole('button', { name: 'Hide details' })).toBeVisible();
});

test('resend the links: confirm, optional corrected address, and the success message', async ({ page }) => {
  const resends: unknown[] = [];
  await signIn(page, {
    'POST orders/ord_1/resend': (r) => {
      resends.push(r.request().postDataJSON());
      return reply(r, 200, { ok: true, message: RESENT, orderId: 'ord_1', links: [], expiresAt: '2026-12-27T00:00:00Z', sent: true, to: 'corrected@riverside.example' });
    },
  });
  await page.getByRole('link', { name: 'Orders', exact: true }).click();
  const card = page.locator('#mg-order-ord_1');
  await card.getByRole('button', { name: 'Show details' }).click();
  await card.getByRole('button', { name: 'Send the download links again' }).click();
  await expect(card.getByText('Send the download links again to buyer@riverside.example?')).toBeVisible();
  await card.getByLabel('Corrected email address (optional)').fill('corrected@riverside.example');
  await card.getByRole('button', { name: 'Send the links' }).click();
  await expect(card.getByRole('status')).toHaveText(RESENT);
  expect(resends).toEqual([{ to: 'corrected@riverside.example' }]);
});

test('resend the links: a refused order shows the reason and nothing is emailed', async ({ page }) => {
  await signIn(page, {
    'GET orders': (r) => reply(r, 200, { ok: true, nextCursor: null, orders: [ORDER_B] }),
    'POST orders/ord_2/resend': (r) => reply(r, 409, { ok: false, error: 'not_paid', status: 'refunded', message: NOT_PAID }),
  });
  await page.getByRole('link', { name: 'Orders', exact: true }).click();
  const card = page.locator('#mg-order-ord_2');
  await card.getByRole('button', { name: 'Show details' }).click();
  await card.getByRole('button', { name: 'Send the download links again' }).click();
  await card.getByRole('button', { name: 'Send the links' }).click();
  await expect(card.getByRole('alert')).toHaveText(NOT_PAID);
  await expect(card.getByText('There is no Stripe page for this order.')).toBeVisible();
});

test('resend the links: when the email fails, the links are shown so they can be sent by hand', async ({ page }) => {
  await signIn(page, {
    'POST orders/ord_1/resend': (r) => reply(r, 502, {
      ok: false, error: 'send_failed', message: SEND_FAILED, to: 'buyer@riverside.example', expiresAt: '2026-12-27T00:00:00Z',
      links: [{ label: 'The Prize - Script.pdf', url: 'https://files.example.com/a' }],
    }),
  });
  await page.getByRole('link', { name: 'Orders', exact: true }).click();
  const card = page.locator('#mg-order-ord_1');
  await card.getByRole('button', { name: 'Show details' }).click();
  await card.getByRole('button', { name: 'Send the download links again' }).click();
  await card.getByRole('button', { name: 'Send the links' }).click();
  await expect(card.getByRole('alert')).toHaveText(SEND_FAILED);
  await expect(card.getByRole('link', { name: 'The Prize - Script.pdf' })).toHaveAttribute('href', 'https://files.example.com/a');
});

test('a 401 from any request sends the person back to sign-in with the message', async ({ page }) => {
  await signIn(page, {
    'GET orders': signedOut,
  });
  await page.getByRole('link', { name: 'Orders', exact: true }).click();
  await expect(page.getByLabel('Email address', { exact: true })).toBeVisible();
  await expect(page.locator('[data-zone="signin-error"]')).toHaveText(SIGNED_OUT_MSG);
  await expect(page.getByRole('link', { name: 'Files', exact: true })).toBeHidden();
});

test('a 429 or a 503 on a data request shows the API message', async ({ page }) => {
  await signIn(page, {
    'GET orders': (r) => reply(r, 429, { ok: false, error: 'rate_limited', message: TOO_MANY }),
  });
  await page.getByRole('link', { name: 'Orders', exact: true }).click();
  await expect(page.locator('[data-zone="orders-error"]')).toHaveText(TOO_MANY);
});

test('a 503 when storage is off shows the API message in the files view', async ({ page }) => {
  await signIn(page, {
    'GET files': (r) => reply(r, 503, { ok: false, error: 'unavailable', message: 'File storage is not available right now.' }),
  });
  await expect(page.locator('[data-zone="app-error"]')).toHaveText('File storage is not available right now.');
});

test('sign out returns to the sign-in step with the API message', async ({ page }) => {
  await signIn(page, {
    'POST logout': (r) => reply(r, 200, { ok: true, message: 'You are signed out.' }),
  });
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByLabel('Email address', { exact: true })).toBeVisible();
  await expect(page.locator('[data-zone="signin-message"]')).toHaveText('You are signed out.');
});

test('the page is not in the sitemap, the menu or the footer, and other pages do not link to it', async ({ page, request }) => {
  const urls = await sitemapUrls(request);
  expect(urls.filter((u) => /\/manage\/?$/.test(new URL(u).pathname))).toEqual([]);
  for (const path of ['/', '/musicals/', '/contact-8/', '/report']) {
    await page.goto(path);
    await expect(page.locator('a[href="/manage"], a[href="/manage/"], a[href^="/manage#"]')).toHaveCount(0);
  }
});

/** Every <loc> of the sitemap index, then of each sitemap (as in report.spec.ts). */
async function sitemapUrls(request: APIRequestContext): Promise<string[]> {
  const index = await (await request.get('/sitemap-index.xml')).text();
  const subs = [...index.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]!).pathname);
  const urls: string[] = [];
  for (const s of subs) {
    const xml = await (await request.get(s)).text();
    urls.push(...[...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!));
  }
  return urls;
}

test('no axe violations, signed out and signed in, at 390 and 1280 px', async ({ page }) => {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await mockApi(page, { 'GET session': signedOut });
    await page.goto('/manage/');
    await expect(page.getByLabel('Email address', { exact: true })).toBeVisible();
    const out = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(out.violations.map((v) => v.id), `signed out ${width}px`).toEqual([]);

    await mockApi(page, signedInHandlers());
    await page.goto('/manage/');
    await expect(page.getByRole('link', { name: 'Files', exact: true })).toBeVisible();
    await expect(page.locator('#home')).toBeVisible();
    const home = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(home.violations.map((v) => v.id), `signed in, Home ${width}px`).toEqual([]);
    await page.getByRole('link', { name: 'Files', exact: true }).click();
    await expect(page.getByRole('region', { name: 'The Prize - Musical Package' })).toBeVisible();
    const inside = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(inside.violations.map((v) => v.id), `signed in ${width}px`).toEqual([]);
  }
});

test('no sideways scroll at 390 and 1280 px, with long file names and the upload panel open', async ({ page }) => {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page);
    await page.getByRole('region', { name: 'The Prize - Musical Package' }).getByRole('button', { name: 'Add a file' }).click();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${width}px: sideways scroll (files)`).toBeLessThanOrEqual(0);
    await page.getByRole('link', { name: 'Orders', exact: true }).click();
    await expect(page.locator('#mg-order-ord_1')).toBeVisible();
    const orderOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(orderOverflow, `${width}px: sideways scroll (orders)`).toBeLessThanOrEqual(0);
  }
});

test('every control has a label, and the controls show a visible focus ring', async ({ page }) => {
  await signIn(page);
  const unlabelled = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-component="manage"] input, [data-component="manage"] select, [data-component="manage"] textarea')]
      .filter((el) => !(el as HTMLInputElement).labels?.length && !el.getAttribute('aria-label'))
      .map((el) => el.id || el.getAttribute('name') || el.tagName));
  expect(unlabelled).toEqual([]);
  await page.getByRole('link', { name: 'Files', exact: true }).focus();
  await page.keyboard.press('Tab');
  const outline = await page.evaluate(() => getComputedStyle(document.activeElement as Element).outlineStyle);
  expect(outline).not.toBe('none');
});

// ------------------------------------------------------------------ A-21: Home tiles and Support Tracker

const REPORTS_PAGE_1 = [
  {
    created: '2026-11-26T03:00:00Z', type: 'broken', page: '/musicals/the-prize/',
    message: 'The buy button hides on my phone when I scroll down the page quickly, and it does not come back.',
    hasScreenshot: true, issueUrl: null, id: 'rpt_a1', reference: '#12', title: 'Fix sticky button', status: 'working', statusText: 'We are working on it.',
    waiting: false, previewUrl: null, forElisa: null, thread: [], canDecide: false, canReply: true,
  },
  {
    created: '2026-11-25T03:00:00Z', type: 'design', page: '/',
    message: 'Spacing under the heading is much too big on a phone. '.repeat(5),
    hasScreenshot: false, issueUrl: 'https://github.com/rdaswav/epmusic/issues/11', id: 'rpt_a2', reference: '#11', status: 'received',
    statusText: 'Received. We will look at it soon.', waiting: false, previewUrl: null, forElisa: null, thread: [], canDecide: false, canReply: true,
  },
  {
    created: '2026-11-24T03:00:00Z', type: 'wording', page: '/contact/',
    message: 'Please check the wording of the price line.', hasScreenshot: false, issueUrl: null, id: 'rpt_a3', reference: null,
    status: 'not-filed', statusText: 'Received. The owner has it by email.', waiting: false, previewUrl: null, forElisa: null, thread: [],
    canDecide: false, canReply: false,
  },
];
const REPORTS_PAGE_2 = [
  {
    created: '2026-11-20T03:00:00Z', type: 'order', page: '/shop/', message: 'An order looks wrong.', hasScreenshot: false, issueUrl: null, id: 'rpt_a4',
    reference: '#9', status: 'live', statusText: 'Done. It is live on the website.', waiting: false, previewUrl: null, forElisa: null, thread: [],
    canDecide: false, canReply: true,
  },
];
const LONG_REPORT = 'Spacing under the heading is much too big on a phone. '.repeat(5);
const reportsHandler: Handler = (r, url) => {
  if (url.searchParams.get('cursor') === 'rc1') return reply(r, 200, { ok: true, nextCursor: null, reports: REPORTS_PAGE_2 });
  return reply(r, 200, { ok: true, github: 'ok', waiting: 0, nextCursor: 'rc1', reports: REPORTS_PAGE_1 });
};
const LINKS: Handler = (r) => reply(r, 200, { ok: true, stripeDashboardUrl: 'https://dashboard.stripe.com/test/' });

test('after sign-in the page opens on Home, and Home is the first item in the menu', async ({ page }) => {
  await signInHome(page, { 'GET links': LINKS });
  await expect(page.locator('#home')).toBeVisible();
  await expect(page.locator('#files')).toBeHidden();
  await expect(page.locator('#orders')).toBeHidden();
  await expect(page.locator('#reports')).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Home', level: 2 })).toBeVisible();
  await expect(page.locator('.manage__tabs a').first()).toHaveText('Home');
  await expect(page.locator('.manage__tabs a[data-tab="home"]')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.manage__tabs')).toContainText('Support Tracker');
});

test('the Home tiles: each is a real link with the right target, and the external ones open in a new tab', async ({ page }) => {
  await signInHome(page, { 'GET links': LINKS });
  const tile = (key: string) => page.locator(`[data-tile="${key}"]`);
  // Inside the site: the editor, the three views, and the report form. No new tab.
  await expect(tile('edit')).toHaveAttribute('href', '/admin/index.html');
  await expect(tile('edit')).toContainText('The editor asks for a separate sign-in.');
  await expect(tile('files')).toHaveAttribute('href', '#files');
  await expect(tile('orders')).toHaveAttribute('href', '#orders');
  await expect(tile('reports')).toHaveAttribute('href', '#reports');
  await expect(tile('report')).toHaveAttribute('href', '/report/');
  for (const key of ['edit', 'files', 'orders', 'reports', 'report']) await expect(tile(key)).not.toHaveAttribute('target', '_blank');
  // Outside the site: Stripe (test mode for a test key, from GET links) and Kit.
  for (const key of ['payments', 'mailing']) {
    await expect(tile(key)).toHaveAttribute('target', '_blank');
    await expect(tile(key)).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(tile(key)).toHaveAccessibleName(/\(opens in a new tab\)/);
  }
  await expect(tile('payments')).toHaveAttribute('href', 'https://dashboard.stripe.com/test/');
  await expect(tile('payments')).toHaveAccessibleName(/Payments and refunds/);
  await expect(tile('mailing')).toHaveAttribute('href', 'https://app.kit.com/');
  await expect(tile('mailing')).toContainText('Kit asks for a separate sign-in.');
  // The content has no Help address, so the Help tile is not there at all.
  await expect(tile('help')).toHaveCount(0);
});

test('the Stripe tile keeps its safe address when the links answer fails', async ({ page }) => {
  await signInHome(page, { 'GET links': (r) => reply(r, 500, { ok: false, error: 'server', message: 'Something went wrong. Please try again.' }) });
  await expect(page.locator('[data-tile="payments"]')).toHaveAttribute('href', 'https://dashboard.stripe.com/');
});

test('Home tiles sit in a grid inside each group: three across at 1280 px, one column at 390 px, with no sideways scroll', async ({ page }) => {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await signInHome(page, { 'GET links': LINKS });
    // The Support group has three tiles here (no Help link): all three across at 1280; one column at 390.
    const boxes = [];
    for (let i = 0; i < 3; i++) boxes.push(await page.locator('[data-group="support"] [data-tile]').nth(i).boundingBox());
    if (width === 1280) {
      expect(boxes[0]!.y).toBeCloseTo(boxes[1]!.y, 0);
      expect(boxes[1]!.y).toBeCloseTo(boxes[2]!.y, 0);
      // The next group starts below the last row.
      const next = await page.locator('[data-group="email"] [data-tile]').boundingBox();
      expect(next!.y).toBeGreaterThan(boxes[0]!.y);
    } else {
      expect(boxes[0]!.x).toBeCloseTo(boxes[1]!.x, 0);
      expect(boxes[1]!.y).toBeGreaterThan(boxes[0]!.y);
    }
    const all = await page.locator('[data-tile]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
    expect(all).toHaveLength(8);
    for (const height of all) expect(height, `${width}px tile height`).toBeGreaterThanOrEqual(44);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${width}px: sideways scroll (home)`).toBeLessThanOrEqual(0);
  }
});

// A-29: the groups.
const GROUP_PLAN = [
  { heading: 'Your website', tiles: ['edit', 'files'] },
  { heading: 'Orders and payments', tiles: ['orders', 'payments'] },
  { heading: 'Support', tiles: ['assistant', 'report', 'reports'] },
  { heading: 'Email', tiles: ['mailing'] },
];

test('Home groups its tiles under four headings, in order, each heading above its own tiles', async ({ page }) => {
  await signInHome(page, { 'GET links': LINKS, 'GET reports': reportsHandler });
  await expect(page.locator('#home > h2')).toHaveText('Home');
  const headings = page.locator('#home .manage__group > h3');
  await expect(headings).toHaveText(GROUP_PLAN.map((g) => g.heading));
  const groups = page.locator('#home .manage__group');
  await expect(groups).toHaveCount(4);
  for (const [i, g] of GROUP_PLAN.entries()) {
    const group = groups.nth(i);
    await expect(group.locator('h3')).toHaveText(g.heading);
    await expect(group.locator('[data-tile]')).toHaveCount(g.tiles.length);
    for (const [j, key] of g.tiles.entries()) await expect(group.locator('[data-tile]').nth(j)).toHaveAttribute('data-tile', key);
    await expect(group).toHaveAccessibleName(g.heading);
  }
  // Tile wording is unchanged by the grouping.
  await expect(page.locator('[data-tile="orders"]')).toContainText('Orders');
  await expect(page.locator('[data-tile="reports"]')).toContainText('Support Tracker');
  // The groups sit top to bottom in the same order on the page.
  const ys = await headings.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top));
  expect([...ys].sort((x, y) => x - y)).toEqual(ys);
});

test('the menu follows the same grouping, and the deep links still open their views', async ({ page }) => {
  await signInHome(page, { 'GET links': LINKS, 'GET reports': reportsHandler });
  const tabs = page.locator('.manage__tabs a');
  await expect(tabs).toHaveText(['Home', 'Files', 'Orders', 'Report assistant', 'Support Tracker']);
  const names = ['Your website', 'Orders and payments', 'Support'];
  for (const name of names) await expect(page.getByRole('list', { name })).toHaveCount(1);
  await expect(page.getByRole('list', { name: 'Support' }).getByRole('link')).toHaveText(['Report assistant', 'Support Tracker']);
  for (const hash of ['files', 'orders', 'assistant', 'reports']) {
    await page.evaluate((h) => { location.hash = h; }, hash);
    await expect(page.locator(`#${hash}`)).toBeVisible();
    await expect(page.locator(`.manage__tabs a[data-tab="${hash}"]`)).toHaveAttribute('aria-current', 'page');
  }
  // The old "What's changed" address opens the board, where changes now live in the Done column.
  await page.evaluate(() => { location.hash = 'changes'; });
  await expect(page.locator('#reports')).toBeVisible();
  await expect(page.locator('.manage__tabs a[data-tab="reports"]')).toHaveAttribute('aria-current', 'page');
});

test('the waiting badge stays on the Support Tracker tile inside the Support group', async ({ page }) => {
  await signInHome(page, { 'GET links': LINKS, 'GET reports': feedbackList() });
  const badge = page.locator('[data-group="support"] [data-tile="reports"] [data-zone="reports-waiting"]');
  await expect(badge).toHaveText('2 waiting for you');
});

test('without a Help link (the content has none) the Support group has three tiles and no Help tile', async ({ page }) => {
  await signInHome(page, { 'GET links': LINKS });
  await expect(page.locator('[data-group="support"] [data-tile]')).toHaveCount(3);
  await expect(page.locator('[data-tile="help"]')).toHaveCount(0);
});

// The board: a ticket per report in the column for its status; a ticket opens the full report in a dialog.
const ticket = (page: Page, id: string) => page.locator(`[data-report="${id}"]`);
const column = (page: Page, col: string) => page.locator(`[data-column="${col}"]`);
const dialog = (page: Page) => page.locator('[data-zone="report-dialog"]');
const tickets = (page: Page) => page.locator('#reports [data-report]');
async function openCard(page: Page, id: string) {
  await ticket(page, id).getByRole('button').click();
  await expect(dialog(page)).toBeVisible();
  return dialog(page);
}
async function closeCard(page: Page) {
  await dialog(page).getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog(page)).toBeHidden();
}

test('Support Tracker board: five columns, a ticket per report in its column, the full report in a dialog, no link to the issue tracker and Load more', async ({ page }) => {
  await signIn(page, { 'GET reports': reportsHandler, 'GET links': LINKS });
  await page.getByRole('link', { name: 'Support Tracker', exact: true }).click();
  await expect(page.locator('#reports')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Support Tracker', level: 2 })).toBeVisible();
  await expect(page.locator('#reports h3.manage__column-head > span:first-child')).toHaveText(['Waiting for you', 'Received', 'Being worked on', 'Going live soon', 'Done']);

  await expect(tickets(page)).toHaveCount(3);
  await expect(column(page, 'working').locator('[data-report]')).toHaveCount(1);
  await expect(column(page, 'received').locator('[data-report]')).toHaveCount(2);
  await expect(column(page, 'waiting')).toContainText('Nothing here.');
  await expect(column(page, 'received').locator('[data-count]')).toHaveText('2');

  const first = ticket(page, 'rpt_a1');
  await expect(column(page, 'working').locator('[data-report="rpt_a1"]')).toBeVisible();
  await expect(first).toContainText('26 Nov 2026');
  await expect(first).toContainText('Broken');
  await expect(first).toContainText('/musicals/the-prize/');
  await expect(first).toContainText('We are working on it.');
  await expect(first).toContainText('#12');

  // A report the team has titled shows that title on its ticket; one not yet titled shows a line of the message.
  await expect(ticket(page, 'rpt_a1').locator('.manage__ticket-text')).toHaveText('Fix sticky button');
  await expect(ticket(page, 'rpt_a2').locator('.manage__ticket-text')).toContainText('Spacing under the heading');
  // The ticket shows one line of the message; the dialog has the whole report.
  const lineBox = (await ticket(page, 'rpt_a2').locator('.manage__ticket-text').boundingBox())!;
  expect(lineBox.height).toBeLessThan(32);
  await expect(ticket(page, 'rpt_a2')).not.toContainText(LONG_REPORT.slice(0, 160));
  const long = await openCard(page, 'rpt_a2');
  await expect(page.getByRole('dialog', { name: 'Design #11' })).toBeVisible();
  // Centred in the window, never wider than it.
  const box = (await long.boundingBox())!;
  const vw = page.viewportSize()!.width;
  expect(Math.abs(box.x - (vw - box.x - box.width))).toBeLessThanOrEqual(2);
  expect(box.width).toBeLessThanOrEqual(vw);
  await expect(long).toContainText(`${LONG_REPORT.slice(0, 160)}…`);
  await expect(long).not.toContainText(LONG_REPORT.slice(0, 200));
  await expect(long).toContainText('No screenshot');
  await expect(long).toContainText('Received. We will look at it soon.');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  await expect(ticket(page, 'rpt_a2').getByRole('button')).toBeFocused();
  // Elisa is never sent to the issue tracker, even when an older answer still carries its address.
  await expect(page.locator('#reports a[href*="github"]')).toHaveCount(0);

  const emailOnly = await openCard(page, 'rpt_a3');
  await expect(emailOnly).toContainText('Received. The owner has it by email.');
  await expect(emailOnly.getByRole('link')).toHaveCount(0);
  await expect(emailOnly.getByRole('button', { name: /Show messages/ })).toHaveCount(0);
  await expect(emailOnly).toContainText('Wording');
  await closeCard(page);

  await expect(page.locator('[data-zone="reports-more"]')).toBeVisible();
  await page.getByRole('button', { name: 'Load more reports' }).click();
  await expect(tickets(page)).toHaveCount(4);
  await expect(column(page, 'done').locator('[data-report="rpt_a4"]')).toContainText('An order looks wrong.');
  await expect(page.locator('[data-zone="reports-more"]')).toBeHidden();
});

test('Support Tracker: an empty list says so, with no Load more', async ({ page }) => {
  await signIn(page, { 'GET reports': (r) => reply(r, 200, { ok: true, nextCursor: null, reports: [] }), 'GET links': LINKS });
  await page.getByRole('link', { name: 'Support Tracker', exact: true }).click();
  await expect(page.locator('[data-zone="reports-none"]')).toHaveText('No reports yet.');
  await expect(page.locator('[data-zone="reports-more"]')).toBeHidden();
});

test('Support Tracker: a 401 sends the person back to sign-in with the message', async ({ page }) => {
  // The reports are read as soon as she is signed in (for the Home count), so the 401 comes straight away.
  await mockApi(page, signedInHandlers({ 'GET reports': signedOut }));
  await page.goto('/manage/');
  await expect(page.getByLabel('Email address', { exact: true })).toBeVisible();
  await expect(page.locator('[data-zone="signin-error"]')).toHaveText(SIGNED_OUT_MSG);
  await expect(page.getByRole('link', { name: 'Files', exact: true })).toBeHidden();
});

test('Back and forward move between the views', async ({ page }) => {
  await signInHome(page, { 'GET links': LINKS, 'GET reports': reportsHandler });
  await page.getByRole('link', { name: 'Files', exact: true }).click();
  await expect(page.locator('#files')).toBeVisible();
  await page.getByRole('link', { name: 'Orders', exact: true }).click();
  await expect(page.locator('#orders')).toBeVisible();
  await page.goBack();
  await expect(page.locator('#files')).toBeVisible();
  await expect(page.locator('#orders')).toBeHidden();
  await page.goBack();
  await expect(page.locator('#home')).toBeVisible();
  await expect(page.locator('#files')).toBeHidden();
  await page.goForward();
  await expect(page.locator('#files')).toBeVisible();
});

test('no axe violations on Home and Support Tracker at 390 and 1280 px', async ({ page }) => {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await signInHome(page, { 'GET links': LINKS, 'GET reports': reportsHandler });
    const home = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(home.violations.map((v) => v.id), `Home ${width}px`).toEqual([]);
    await page.getByRole('link', { name: 'Support Tracker', exact: true }).click();
    await expect(tickets(page).first()).toBeVisible();
    const reports = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(reports.violations.map((v) => v.id), `Support Tracker ${width}px`).toEqual([]);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${width}px: sideways scroll (reports)`).toBeLessThanOrEqual(0);
  }
});

// ------------------------------------------------------------------ A-28: the feedback loop pages
// Every answer is a mock shaped like deliverables/H-manage-api.md "Feedback loop (C-21)"; nothing reaches the Worker or the issue tracker.

const PREVIEW = 'https://fix-issue-12-epmusic.example.workers.dev/';
const FB_READY = {
  id: 'rpt_ready', created: '2026-11-29T03:00:00Z', type: 'design', page: '/musicals/the-prize/', message: 'The cast photo cuts off the faces.',
  hasScreenshot: true, issueUrl: null, reference: '#12', status: 'ready', statusText: 'Ready for you to look at.', waiting: true,
  previewUrl: PREVIEW, forElisa: 'The cast photo now shows faces.\nIt looks the same on a phone.',
  thread: [
    { from: 'team', at: '2026-11-29T04:00:00Z', text: 'Which phone was it on?' },
    { from: 'you', at: '2026-11-29T05:00:00Z', text: 'My iPhone.' },
  ],
  canDecide: true, canReply: true,
};
const FB_QUESTION = {
  id: 'rpt_question', created: '2026-11-28T03:00:00Z', type: 'broken', page: '/', message: 'A button does not work.', hasScreenshot: false,
  issueUrl: null, reference: '#13', status: 'needs-info', statusText: 'We have a question for you.', waiting: true, previewUrl: null, forElisa: null,
  thread: [{ from: 'team', at: '2026-11-28T04:00:00Z', text: 'Which button was it?' }], canDecide: false, canReply: true,
};
const FB_WORKING = {
  id: 'rpt_working', created: '2026-11-27T03:00:00Z', type: 'wording', page: '/contact/', message: 'A typo.', hasScreenshot: false, issueUrl: null,
  reference: '#11', status: 'working', statusText: 'We are working on it.', waiting: false, previewUrl: null, forElisa: null, thread: [],
  canDecide: false, canReply: true,
};
const FB_EMAIL = {
  id: 'rpt_email', created: '2026-11-26T03:00:00Z', type: 'order', page: '/shop/', message: 'Sent by email only.', hasScreenshot: false, issueUrl: null,
  reference: null, status: 'not-filed', statusText: 'Received. The owner has it by email.', waiting: false, previewUrl: null, forElisa: null,
  thread: [], canDecide: false, canReply: false,
};
const ANY_URL = new URL('http://x/');
const feedbackList = (over: Record<string, unknown> = {}, reports: unknown[] = [FB_READY, FB_QUESTION, FB_WORKING, FB_EMAIL]): Handler =>
  (r) => reply(r, 200, { ok: true, github: 'ok', waiting: 2, nextCursor: null, reports, ...over });

async function openReports(page: Page, handlers: Record<string, Handler> = {}) {
  await signInHome(page, { 'GET links': LINKS, 'GET reports': feedbackList(), ...handlers });
  await page.getByRole('link', { name: 'Support Tracker', exact: true }).click();
  await expect(page.locator('#reports')).toBeVisible();
  await expect(tickets(page)).not.toHaveCount(0);
}
const LOOKS_GOOD = { name: 'Looks good', exact: true } as const;
const NEEDS_WORK = { name: 'Needs more work', exact: true } as const;

test("Home shows how many reports wait for her, on the Support Tracker tile", async ({ page }) => {
  await signInHome(page, { 'GET links': LINKS, 'GET reports': feedbackList() });
  const tile = page.locator('[data-tile="reports"]');
  await expect(tile.locator('[data-zone="reports-waiting"]')).toHaveText('2 waiting for you');
  await expect(tile).toHaveAccessibleName(/Support Tracker.*2 waiting for you/);
  // "What's changed" is no longer a tile or a menu item: changes show in the board's Done column.
  await expect(page.locator('[data-tile="changes"]')).toHaveCount(0);
  await expect(page.locator('.manage__tabs a[data-tab="changes"]')).toHaveCount(0);
});

test('Home shows "1 waiting for you" for one, and nothing for none or when the count is not known', async ({ page }) => {
  await signInHome(page, { 'GET reports': feedbackList({ waiting: 1 }) });
  await expect(page.locator('[data-zone="reports-waiting"]')).toHaveText('1 waiting for you');
  const none = await page.context().newPage();
  await signInHome(none, { 'GET reports': feedbackList({ waiting: 0 }) });
  await expect(none.locator('#reports [data-report]')).toHaveCount(4);
  await expect(none.locator('[data-zone="reports-waiting"]')).toBeHidden();
  const unknown = await page.context().newPage();
  await signInHome(unknown, { 'GET reports': feedbackList({ waiting: null, github: 'unavailable' }) });
  await expect(unknown.locator('#reports [data-report]')).toHaveCount(4);
  await expect(unknown.locator('[data-zone="reports-waiting"]')).toBeHidden();
});

test('each report shows its status in plain words, the change to look at, and the "For Elisa" text; email-only reports are plain', async ({ page }) => {
  await openReports(page);
  // What waits for her is in the first column, and marked.
  await expect(column(page, 'waiting').locator('[data-report]')).toHaveCount(2);
  await expect(column(page, 'waiting').locator('[data-count]')).toHaveText('2');
  await expect(ticket(page, 'rpt_ready')).toHaveClass(/is-waiting/);
  await expect(ticket(page, 'rpt_working')).not.toHaveClass(/is-waiting/);
  await expect(ticket(page, 'rpt_ready')).toContainText('2 messages');
  await expect(column(page, 'working').locator('[data-report="rpt_working"]')).toBeVisible();
  await expect(column(page, 'received').locator('[data-report="rpt_email"]')).toBeVisible();

  const ready = await openCard(page, 'rpt_ready');
  await expect(ready).toContainText('Ready for you to look at.');
  await expect(ready).toContainText('#12');
  await expect(ready).toContainText('What we changed');
  await expect(ready).toContainText('The cast photo now shows faces.');
  const look = ready.getByRole('link', { name: 'Look at the change (opens in a new tab)' });
  await expect(look).toHaveAttribute('href', PREVIEW);
  await expect(look).toHaveAttribute('target', '_blank');
  await expect(look).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(ready.getByRole('button', LOOKS_GOOD)).toBeVisible();
  await expect(ready.getByRole('button', NEEDS_WORK)).toBeVisible();
  await closeCard(page);

  const q = await openCard(page, 'rpt_question');
  await expect(q).toContainText('We have a question for you.');
  await expect(q.getByRole('link', { name: /Look at the change/ })).toHaveCount(0);
  await expect(q.getByRole('button', LOOKS_GOOD)).toBeHidden();
  await closeCard(page);
  await expect(ticket(page, 'rpt_working')).toContainText('We are working on it.');
  const email = await openCard(page, 'rpt_email');
  await expect(email).toContainText('Received. The owner has it by email.');
  await expect(email.getByRole('textbox')).toHaveCount(0);
  await closeCard(page);
  // Never a link to the issue tracker or anything outside the site except the preview.
  await expect(page.locator('#reports a[href*="github"]')).toHaveCount(0);
});

test('a question waiting for her opens its messages and the reply box; the others start closed', async ({ page }) => {
  await openReports(page);
  const q = await openCard(page, 'rpt_question');
  await expect(q.getByText('Which button was it?')).toBeVisible();
  await expect(q.getByText('From the team')).toBeVisible();
  await expect(q.getByLabel('Write to us')).toBeVisible();
  await closeCard(page);
  const ready = await openCard(page, 'rpt_ready');
  await expect(ready.getByText('Which phone was it on?')).toBeHidden();
  await ready.getByRole('button', { name: 'Show messages (2)' }).click();
  await expect(ready.getByText('Which phone was it on?')).toBeVisible();
  await expect(ready.getByText('My iPhone.')).toBeVisible();
  await expect(ready.getByText('From you').first()).toBeVisible();
  await ready.getByRole('button', { name: 'Hide messages (2)' }).click();
  await expect(ready.getByText('My iPhone.')).toBeHidden();
});

test('Looks good: sends the decision once, shows the thanks and the new status, and the waiting count goes down', async ({ page }) => {
  const posts: unknown[] = [];
  await openReports(page, {
    'POST reports/rpt_ready/decision': async (r) => {
      posts.push(r.request().postDataJSON());
      await new Promise((resolve) => setTimeout(resolve, 300));
      await reply(r, 200, { ok: true, message: 'Thank you. You said it looks good.', status: 'approved', statusText: 'You said it looks good. It will go live soon.', decision: 'Looks good' });
    },
  });
  const ready = await openCard(page, 'rpt_ready');
  await ready.getByRole('button', LOOKS_GOOD).dblclick();
  await expect(ready.getByText('Thank you. You said it looks good.')).toBeVisible();
  expect(posts).toEqual([{ decision: 'approve' }]);
  await expect(ready).toContainText('You said it looks good. It will go live soon.');
  await expect(ready.getByRole('button', LOOKS_GOOD)).toBeHidden();
  await expect(ready.getByRole('button', NEEDS_WORK)).toBeVisible();
  // The ticket moves to "Going live soon".
  await closeCard(page);
  await expect(column(page, 'approved').locator('[data-report="rpt_ready"]')).toBeVisible();
  await expect(column(page, 'waiting').locator('[data-count]')).toHaveText('1');
  await expect(ticket(page, 'rpt_ready')).not.toHaveClass(/is-waiting/);
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await expect(page.locator('[data-zone="reports-waiting"]')).toHaveText('1 waiting for you');
  // The thread shows what she pressed.
  await page.getByRole('link', { name: 'Support Tracker', exact: true }).click();
  await openCard(page, 'rpt_ready');
  await ready.getByRole('button', { name: /Show messages/ }).click();
  await expect(ready.getByText('You pressed Looks good.')).toBeVisible();
});

test('Needs more work: a note is needed first; it is sent with the note, and the status changes', async ({ page }) => {
  const posts: unknown[] = [];
  await openReports(page, {
    'POST reports/rpt_ready/decision': async (r) => {
      posts.push(r.request().postDataJSON());
      await reply(r, 200, { ok: true, message: 'Thank you. Your note has been sent.', status: 'changes-requested', statusText: 'You asked for more work. We are on it.', decision: 'Needs more work' });
    },
  });
  const ready = await openCard(page, 'rpt_ready');
  await ready.getByRole('button', NEEDS_WORK).click();
  await expect(ready.getByLabel('What needs more work?')).toBeFocused();
  await ready.getByRole('button', { name: 'Send note' }).click();
  await expect(ready.getByText('Please say what needs more work.')).toBeVisible();
  expect(posts).toEqual([]);
  await ready.getByLabel('What needs more work?').fill('The faces are still cut off on my phone.');
  await ready.getByRole('button', { name: 'Send note' }).click();
  await expect(ready.getByText('Thank you. Your note has been sent.')).toBeVisible();
  expect(posts).toEqual([{ decision: 'changes', note: 'The faces are still cut off on my phone.' }]);
  await expect(ready).toContainText('You asked for more work. We are on it.');
  await expect(ready.getByLabel('What needs more work?')).toBeHidden();
  await expect(ready.getByRole('button', LOOKS_GOOD)).toBeVisible();
  await expect(ready.getByRole('button', NEEDS_WORK)).toBeHidden();
  await closeCard(page);
  await expect(column(page, 'working').locator('[data-report="rpt_ready"]')).toBeVisible();
});

test("a decision that fails shows the server's words, keeps her note, and can be tried again", async ({ page }) => {
  let calls = 0;
  await openReports(page, {
    'POST reports/rpt_ready/decision': async (r) => {
      calls++;
      if (calls === 1) return reply(r, 502, { ok: false, error: 'github_unavailable', message: 'This could not be sent just now. Please try again in a few minutes.' });
      if (calls === 2) return reply(r, 429, { ok: false, error: 'rate_limited', message: 'Too many attempts. Please wait a while and try again.' });
      return reply(r, 200, { ok: true, message: 'Thank you. Your note has been sent.', status: 'changes-requested', statusText: 'You asked for more work. We are on it.', decision: 'Needs more work' });
    },
  });
  const ready = await openCard(page, 'rpt_ready');
  await ready.getByRole('button', NEEDS_WORK).click();
  await ready.getByLabel('What needs more work?').fill('Still too dark.');
  await ready.getByRole('button', { name: 'Send note' }).click();
  await expect(ready.getByText('This could not be sent just now. Please try again in a few minutes.')).toBeVisible();
  await expect(ready.getByLabel('What needs more work?')).toHaveValue('Still too dark.');
  await expect(ready.getByRole('button', { name: 'Send note' })).toBeEnabled();
  await ready.getByRole('button', { name: 'Send note' }).click();
  await expect(ready.getByText('Too many attempts. Please wait a while and try again.')).toBeVisible();
  await ready.getByRole('button', { name: 'Send note' }).click();
  await expect(ready.getByText('Thank you. Your note has been sent.')).toBeVisible();
  expect(calls).toBe(3);
});

test('Looks good that fails shows the message in the card and leaves the buttons working', async ({ page }) => {
  await openReports(page, {
    'POST reports/rpt_ready/decision': (r) => reply(r, 502, { ok: false, error: 'github_unavailable', message: 'This could not be sent just now. Please try again in a few minutes.' }),
  });
  const ready = await openCard(page, 'rpt_ready');
  await ready.getByRole('button', LOOKS_GOOD).click();
  await expect(ready.getByText('This could not be sent just now. Please try again in a few minutes.')).toBeVisible();
  await expect(ready.getByRole('button', LOOKS_GOOD)).toBeEnabled();
  await expect(ready).toContainText('Ready for you to look at.');
});

test('a change that is no longer on offer reloads the list and says so', async ({ page }) => {
  let lists = 0;
  const stale = { ...FB_READY, status: 'working', statusText: 'We are working on it.', canDecide: false, previewUrl: null };
  await openReports(page, {
    'GET reports': (r) => { lists++; return feedbackList({}, lists === 1 ? [FB_READY, FB_QUESTION] : [stale, FB_QUESTION])(r, ANY_URL); },
    'POST reports/rpt_ready/decision': (r) => reply(r, 409, { ok: false, error: 'not_ready', message: 'There is no change to look at yet for this report.' }),
  });
  await (await openCard(page, 'rpt_ready')).getByRole('button', LOOKS_GOOD).click();
  // The board is read again (the dialog closes) and the report has moved on.
  await expect(page.locator('[data-zone="reports-error"]')).toHaveText('There is no change to look at yet for this report.');
  await expect(dialog(page)).toBeHidden();
  await expect(column(page, 'working').locator('[data-report="rpt_ready"]')).toContainText('We are working on it.');
  const again = await openCard(page, 'rpt_ready');
  await expect(again.getByRole('button', LOOKS_GOOD)).toBeHidden();
});

test('a decision when the session has ended sends her back to sign-in with the message', async ({ page }) => {
  await openReports(page, { 'POST reports/rpt_ready/decision': signedOut });
  await (await openCard(page, 'rpt_ready')).getByRole('button', LOOKS_GOOD).click();
  await expect(page.getByLabel('Email address', { exact: true })).toBeVisible();
  await expect(page.locator('[data-zone="signin-error"]')).toHaveText(SIGNED_OUT_MSG);
});

test('a reply is sent once, shown in the thread, clears the box, and answers the question (the count goes down)', async ({ page }) => {
  const posts: unknown[] = [];
  await openReports(page, {
    'POST reports/rpt_question/reply': async (r) => {
      posts.push(r.request().postDataJSON());
      await new Promise((resolve) => setTimeout(resolve, 300));
      await reply(r, 200, { ok: true, message: 'Thank you. Your message has been sent.', status: 'working', statusText: 'We are working on it.' });
    },
  });
  const q = await openCard(page, 'rpt_question');
  await q.getByRole('button', { name: 'Send message' }).click();
  await expect(q.getByText('Please write a message.')).toBeVisible();
  expect(posts).toEqual([]);
  await q.getByLabel('Write to us').fill('It was the Buy now button.\nOn the home page.');
  await q.getByRole('button', { name: 'Send message' }).dblclick();
  await expect(q.getByText('Thank you. Your message has been sent.')).toBeVisible();
  expect(posts).toEqual([{ message: 'It was the Buy now button.\nOn the home page.' }]);
  await expect(q.getByLabel('Write to us')).toHaveValue('');
  await expect(q.getByText('It was the Buy now button.')).toBeVisible();
  await expect(q).toContainText('We are working on it.');
  await closeCard(page);
  await expect(column(page, 'working').locator('[data-report="rpt_question"]')).toContainText('2 messages');
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await expect(page.locator('[data-zone="reports-waiting"]')).toHaveText('1 waiting for you');
});

test("a reply that fails shows the server's words and keeps what she wrote", async ({ page }) => {
  await openReports(page, {
    'POST reports/rpt_question/reply': (r) => reply(r, 400, { ok: false, error: 'text_invalid', message: 'Your text has characters that cannot be sent. Please remove them and try again.' }),
  });
  const q = await openCard(page, 'rpt_question');
  await q.getByLabel('Write to us').fill('A careful answer');
  await q.getByRole('button', { name: 'Send message' }).click();
  await expect(q.getByText('Your text has characters that cannot be sent. Please remove them and try again.')).toBeVisible();
  await expect(q.getByLabel('Write to us')).toHaveValue('A careful answer');
  await expect(q.getByRole('button', { name: 'Send message' })).toBeEnabled();
});

test('a reply too long is refused in the browser before anything is sent', async ({ page }) => {
  const posts: unknown[] = [];
  await openReports(page, { 'POST reports/rpt_question/reply': (r) => { posts.push(1); return reply(r, 200, { ok: true }); } });
  const q = await openCard(page, 'rpt_question');
  await q.getByLabel('Write to us').fill('a'.repeat(4001));
  await q.getByRole('button', { name: 'Send message' }).click();
  await expect(q.getByText('Your message is too long. Please keep it under 4000 characters.')).toBeVisible();
  expect(posts).toEqual([]);
});

test('Support Tracker: a note shows when the latest status could not be read, and an error has Try again', async ({ page }) => {
  await openReports(page, { 'GET reports': feedbackList({ github: 'unavailable', waiting: null }, [FB_WORKING]) });
  await expect(page.locator('[data-zone="reports-note"]')).toContainText('The latest progress is not available right now');
  await expect(ticket(page, 'rpt_working')).toContainText('We are working on it.');

  const failing = await page.context().newPage();
  let n = 0;
  await signInHome(failing, {
    'GET reports': (r) => {
      n++;
      return n <= 2 ? reply(r, 500, { ok: false, error: 'server', message: 'Something went wrong. Please try again.' }) : feedbackList({}, [FB_WORKING])(r, ANY_URL);
    },
  });
  await failing.getByRole('link', { name: 'Support Tracker', exact: true }).click();
  await expect(failing.locator('[data-zone="reports-error"]')).toHaveText('Something went wrong. Please try again.');
  await failing.getByRole('button', { name: 'Try again' }).click();
  await expect(failing.locator('#reports [data-report]')).toHaveCount(1);
  await expect(failing.locator('[data-zone="reports-error"]')).toHaveText('');
});

test('signed out: the sign-in step says why to sign in, and a link to #reports comes back to the reports after sign-in', async ({ page }) => {
  let signedInNow = false;
  await mockApi(page, {
    ...signedInHandlers({ 'GET reports': feedbackList(), 'GET links': LINKS }),
    'GET session': (r) => (signedInNow ? reply(r, 200, { ok: true, email: EMAIL }) : signedOut(r, ANY_URL)),
    'POST login': (r) => reply(r, 200, { ok: true, message: CODE_SENT }),
    'POST verify': (r) => { signedInNow = true; return reply(r, 200, { ok: true, message: SIGNED_IN, email: EMAIL, expiresAt: '2026-11-27T12:00:00Z' }); },
  });
  await page.goto('/manage/#reports');
  await expect(page.locator('[data-zone="signin-note"]')).toHaveText(/Sign in so your reports can be answered here/);
  await page.getByLabel('Email address', { exact: true }).fill(EMAIL);
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await page.getByLabel('Six-digit code').fill('123456');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('#reports')).toBeVisible();
  await expect(tickets(page)).toHaveCount(4);
});

const FB_LIVE = { ...FB_WORKING, id: 'rpt_live', reference: '#10', status: 'live', statusText: 'Done. It is live on the website.', forElisa: 'The price line now reads clearly.' };

test("What's changed lives in the Done column: a change dates its report's ticket; a change for no report on the board gets its own ticket", async ({ page }) => {
  await signInHome(page, {
    'GET links': LINKS, 'GET reports': feedbackList({}, [FB_READY, FB_LIVE]),
    'GET changes': (r) => reply(r, 200, {
      ok: true, github: 'ok',
      changes: [
        { mergedAt: '2026-11-29T01:00:00Z', summary: 'The price line now reads clearly.', reports: [{ id: 'rpt_live', reference: '#10' }] },
        { mergedAt: '2026-11-20T01:00:00Z', summary: 'The footer now shows the phone number.', reports: [{ id: 'rpt_old', reference: '#4' }] },
        { mergedAt: '2026-11-18T01:00:00Z', summary: 'A smaller fix.', reports: [] },
      ],
    }),
  });
  await page.goto('/manage/#changes');
  await expect(page.locator('#reports')).toBeVisible();
  const done = column(page, 'done');
  await expect(done.locator('[data-report="rpt_live"]')).toContainText('Changed on 29 Nov 2026');
  const loose = done.locator('[data-change]');
  await expect(loose).toHaveCount(2);
  await expect(loose.nth(0)).toContainText('Website change');
  await expect(loose.nth(0)).toContainText('The footer now shows the phone number.');
  await expect(loose.nth(0)).toContainText('20 Nov 2026');
  await expect(loose.nth(0)).toContainText('For your report #4');
  await expect(loose.nth(1)).not.toContainText('For your report');
  await expect(loose.nth(0).getByRole('button')).toHaveCount(0);
  await expect(done.locator('[data-count]')).toHaveText('3');
  // The dialog for the live report has the change in her words.
  const live = await openCard(page, 'rpt_live');
  await expect(live).toContainText('What we changed');
  await expect(live).toContainText('The price line now reads clearly.');
});

test('the board still works when the changes cannot be read, and a 401 there sends her back to sign-in', async ({ page }) => {
  await mockApi(page, signedInHandlers({ 'GET reports': feedbackList({}, [FB_LIVE]), 'GET changes': (r) => reply(r, 502, { ok: false, error: 'github_unavailable', message: 'The list of changes is not available right now. Please try again later.' }) }));
  await page.goto('/manage/#reports');
  await expect(column(page, 'done').locator('[data-report="rpt_live"]')).toContainText('Received 27 Nov 2026');
  await expect(column(page, 'done').locator('[data-change]')).toHaveCount(0);
  await expect(page.locator('[data-zone="reports-error"]')).toHaveText('');

  const out = await page.context().newPage();
  await mockApi(out, signedInHandlers({ 'GET reports': feedbackList(), 'GET changes': signedOut }));
  await out.goto('/manage/#reports');
  await expect(out.getByLabel('Email address', { exact: true })).toBeVisible();
  await expect(out.locator('[data-zone="signin-error"]')).toHaveText(SIGNED_OUT_MSG);
});

test('Recent changes names the four feedback loop actions', async ({ page }) => {
  await signIn(page, {
    'GET reports': feedbackList(),
    'GET audit': (r) => reply(r, 200, {
      ok: true,
      entries: [
        { id: 4, at: '2026-11-30T04:00:00Z', email: EMAIL, action: 'report-decision', detail: 'rpt_1 #12 looks good' },
        { id: 3, at: '2026-11-30T03:00:00Z', email: EMAIL, action: 'report-reply', detail: 'rpt_1 #12 (5 characters)' },
        { id: 2, at: '2026-11-30T02:00:00Z', email: EMAIL, action: 'status-email', detail: 'rpt_1 #12 ready' },
        { id: 1, at: '2026-11-30T01:00:00Z', email: EMAIL, action: 'github-webhook', detail: 'delivery d1 #12' },
      ],
    }),
  });
  await page.getByText('Recent changes').click();
  const recent = page.locator('[data-zone="recent-list"]');
  await expect(recent).toContainText('Said whether a change looks good');
  await expect(recent).toContainText('Wrote about a report');
  await expect(recent).toContainText('Sent a report update by email');
  await expect(recent).toContainText('Report progress updated');
  await expect(recent).not.toContainText('Another change');
  await expect(recent).not.toContainText('rpt_1');
});

test('no axe violations or sideways scroll on the board and the report dialog (every part open) at 390 and 1280 px', async ({ page }) => {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await signInHome(page, {
      'GET links': LINKS, 'GET reports': feedbackList({}, [FB_READY, FB_QUESTION, FB_WORKING, FB_EMAIL, FB_LIVE]),
      'GET changes': (r) => reply(r, 200, { ok: true, github: 'ok', changes: [{ mergedAt: '2026-11-29T01:00:00Z', summary: 'The cast photo now shows faces.', reports: [{ id: 'rpt_x', reference: '#3' }] }] }),
    });
    const home = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(home.violations.map((v) => v.id), `Home ${width}px`).toEqual([]);
    await page.getByRole('link', { name: 'Support Tracker', exact: true }).click();
    await expect(column(page, 'done').locator('[data-change]')).toHaveCount(1);
    const board = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(board.violations.map((v) => v.id), `board ${width}px`).toEqual([]);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${width}px: sideways scroll (board)`).toBeLessThanOrEqual(0);
    for (const b of await tickets(page).getByRole('button').all()) {
      expect((await b.boundingBox())!.height, `${width}px ticket height`).toBeGreaterThanOrEqual(44);
    }
    const ready = await openCard(page, 'rpt_ready');
    await ready.getByRole('button', NEEDS_WORK).click();
    await ready.getByRole('button', { name: /Show messages/ }).click();
    await expect(ready.getByLabel('Write to us')).toBeVisible();
    await ready.getByRole('button', { name: 'Send note' }).click();
    await expect(ready.getByText('Please say what needs more work.')).toBeVisible();
    const reports = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(reports.violations.map((v) => v.id), `report dialog ${width}px`).toEqual([]);
    const overflow2 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow2, `${width}px: sideways scroll (dialog)`).toBeLessThanOrEqual(0);
    for (const b of await ready.getByRole('button').all()) {
      if (await b.isVisible()) expect((await b.boundingBox())!.height, `${width}px button height`).toBeGreaterThanOrEqual(44);
    }
  }
});

test('the signed-out sign-in step has no axe violations with the new line', async ({ page }) => {
  await mockApi(page, { 'GET session': signedOut });
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/manage/');
    await expect(page.locator('[data-zone="signin-note"]')).toBeVisible();
    const res = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(res.violations.map((v) => v.id), `sign-in ${width}px`).toEqual([]);
  }
});

// C-22: the report assistant. The API is stubbed; what is checked is the page: chat, editable draft, the exact body sent, the done message.
test('report assistant: chat, make a report, check it, send it', async ({ page }) => {
  const sent: { chat: any[]; draft: any[]; submit: any[] } = { chat: [], draft: [], submit: [] };
  await signIn(page, {
    'GET links': LINKS,
    'GET reports': reportsHandler,
    'POST assistant/chat': (r) => { sent.chat.push(JSON.parse(r.request().postData() ?? '{}')); return reply(r, 200, { ok: true, reply: 'Which page is your photo on?' }); },
    'POST assistant/draft': (r) => { sent.draft.push(JSON.parse(r.request().postData() ?? '{}')); return reply(r, 200, { ok: true, draft: { type: 'design', page: '/ourteam', message: 'Move my photo down so my chin is near the bottom.' } }); },
    'POST assistant/submit': (r) => { sent.submit.push(JSON.parse(r.request().postData() ?? '{}')); return reply(r, 200, { ok: true, filed: true, emailed: true, id: 'rpt_x', reference: '#44', message: 'Thank you. Your report was received.' }); },
  });
  await page.evaluate(() => { location.hash = 'assistant'; });
  await expect(page.getByRole('heading', { name: 'Report assistant', level: 2 })).toBeVisible();
  await expect(page.locator('[data-zone="assistant-log"]')).toContainText('Hello! What would you like changed, or what went wrong?');
  await expect(page.locator('[data-zone="assistant-draft"]')).toBeHidden();

  // An empty draft is refused without calling the API.
  await page.getByRole('button', { name: 'Make my report' }).click();
  await expect(page.locator('[data-zone="assistant-error"]')).toHaveText('Please tell me what you would like changed first.');
  expect(sent.draft).toHaveLength(0);

  await page.getByLabel('Your message').fill('Please move my photo down <b>a little</b>.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const log = page.locator('[data-zone="assistant-log"]');
  await expect(log).toContainText('Which page is your photo on?');
  await expect(log).toContainText('<b>a little</b>');           // shown as text, never as HTML
  await expect(log.locator('b')).toHaveCount(0);
  expect(sent.chat[0].messages).toEqual([{ role: 'user', content: 'Please move my photo down <b>a little</b>.' }]);

  await page.getByRole('button', { name: 'Make my report' }).click();
  const draft = page.locator('[data-zone="assistant-draft"]');
  await expect(draft).toBeVisible();
  await expect(page.getByLabel('What kind of report is this?')).toHaveValue('design');
  await expect(page.getByLabel('Which page is it about?')).toHaveValue('/ourteam');
  await expect(page.getByLabel('What should change?')).toHaveValue('Move my photo down so my chin is near the bottom.');

  // She can change the draft, and a bad page is refused before anything is sent.
  await page.getByLabel('Which page is it about?').fill('ourteam');
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(page.locator('[data-zone="assistant-draft-error"]')).toHaveText('Please say which page it is about, starting with a /.');
  expect(sent.submit).toHaveLength(0);

  await page.getByLabel('Which page is it about?').fill('/ourteam');
  await page.getByLabel('What should change?').fill('Move my photo down a little. Chin close to the bottom.');
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(page.locator('[data-zone="assistant-done-text"]')).toHaveText('Thank you. Your report #44 was sent. You can follow it in Support Tracker.');
  expect(sent.submit).toHaveLength(1);
  expect(sent.submit[0]).toMatchObject({ type: 'design', page: '/ourteam', message: 'Move my photo down a little. Chin close to the bottom.' });
  expect(sent.submit[0].viewport).toMatch(/^\d{2,5}x\d{2,5}$/);
  await expect(page.locator('[data-zone="assistant-chat"]')).toBeHidden();

  await page.getByRole('button', { name: 'Write another report' }).click();
  await expect(page.locator('[data-zone="assistant-chat"]')).toBeVisible();
  await expect(log.locator(':scope > li')).toHaveCount(1);
});

test('report assistant: when it is not available the person is told and can still write the report by hand', async ({ page }) => {
  await signIn(page, {
    'GET links': LINKS,
    'GET reports': reportsHandler,
    'POST assistant/chat': (r) => reply(r, 503, { ok: false, error: 'unavailable', message: 'The report assistant is not available right now. You can use the report form instead.' }),
    'POST assistant/draft': (r) => reply(r, 503, { ok: false, error: 'unavailable', message: 'The report assistant is not available right now. You can use the report form instead.' }),
  });
  await page.evaluate(() => { location.hash = 'assistant'; });
  await page.getByLabel('Your message').fill('Change the heading on the home page.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('[data-zone="assistant-error"]')).toContainText('not available right now');
  // Her message is put back in the box and is not shown as sent.
  await expect(page.getByLabel('Your message')).toHaveValue('Change the heading on the home page.');
  await expect(page.locator('[data-zone="assistant-log"] > li')).toHaveCount(1);
  // The way out is always on the page: the report form.
  await expect(page.locator('#assistant').getByRole('link', { name: 'report form' })).toHaveAttribute('href', '/report/');
});

test('report assistant: no axe violations or sideways scroll with the chat and the draft open at 390 and 1280 px', async ({ page }) => {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, {
      'GET links': LINKS,
      'GET reports': reportsHandler,
      'POST assistant/chat': (r) => reply(r, 200, { ok: true, reply: 'Which page is your photo on? It helps to know the exact page so the team can find it quickly.' }),
      'POST assistant/draft': (r) => reply(r, 200, { ok: true, draft: { type: 'wording', page: '/', message: 'Change the heading.' } }),
    });
    await page.evaluate(() => { location.hash = 'assistant'; });
    await page.getByLabel('Your message').fill('Change the heading on the home page, please.');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.locator('[data-zone="assistant-log"]')).toContainText('Which page is your photo on?');
    await page.getByRole('button', { name: 'Make my report' }).click();
    await expect(page.locator('[data-zone="assistant-draft"]')).toBeVisible();
    const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(axe.violations.map((v) => v.id), `assistant ${width}px`).toEqual([]);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${width}px: sideways scroll (assistant)`).toBeLessThanOrEqual(0);
  }
});
