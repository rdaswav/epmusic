// C-19: choreography playlists. Validation at catalogue build time, delivery in the buyer, resend and owner
// emails (before the download links), nothing for other products, and the private-field filter that keeps
// the URL out of every page and island.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import type { Catalogue } from '../../src/lib/catalogue';
import { createPendingOrder, type D1Database, type OrderRow } from '../../src/lib/db';
import { EMAIL_TEXT, renderBuyerEmail, renderOwnerEmail, renderResendEmail } from '../../src/lib/email';
import { createSendLinks } from '../../src/lib/email-resend';
import { fulfilOrder, type FulfilmentContext } from '../../src/lib/fulfilment';
import { fulfilmentSteps } from '../../src/lib/fulfilment-steps';
import { playlistFor } from '../../src/lib/playlist';
import { MAX_PLAYLIST_URL_LENGTH, playlistUrlProblem } from '../../src/lib/playlist-url.mjs';
import { PRIVATE_FIELDS, publicData, withoutPrivateFields } from '../../src/lib/tina-request';
import { resetDb } from './helpers/d1';

vi.mock('../../src/lib/catalogue', () => ({ getCatalogue: () => { throw new Error('use deps.catalogue'); } }));

const root = resolve(__dirname, '../..');
const catalogue = buildCatalogue(root) as Catalogue;
const products = Object.values(catalogue.products);
const choreos = products.filter((p) => p.kind === 'choreography');
const pkg = products.find((p) => p.kind === 'package' && p.available)!;
const perusal = products.find((p) => p.kind === 'perusal')!;
const NOW = new Date('2026-11-23T01:02:03.000Z');

/** The four playlists the client supplied, by product file name. */
const PLAYLISTS: Record<string, string> = {
  'when-i-grow-up-choreography-video': 'https://www.youtube.com/playlist?list=PLT-x63ZLzZDJceE9OoJ2GUaBfr2NEoUZR',
  'the-talent-show-choreography-videos': 'https://www.youtube.com/playlist?list=PLT-x63ZLzZDLYKzRqLenHPIa4z8IqCIEm',
  'the-prize-choreography-video': 'https://www.youtube.com/playlist?list=PLT-x63ZLzZDJRXzF73TBcJL2G64_V3Bi7',
  'it-s-a-jungle-out-there-choreography-video': 'https://www.youtube.com/playlist?list=PLT-x63ZLzZDLZgO52mQd4Xozzk5KmmWDb',
};
const LABEL = EMAIL_TEXT.buyerPlaylistLabel;

describe('playlist link validation', () => {
  it.each([
    'https://www.youtube.com/playlist?list=PLT-x63ZLzZDJceE9OoJ2GUaBfr2NEoUZR',
    'https://youtube.com/playlist?list=PLT-x63ZLzZDJceE9OoJ2GUaBfr2NEoUZR',
  ])('accepts %s', (u) => expect(playlistUrlProblem(u)).toBeNull());

  it.each([
    ['http, not https', 'http://www.youtube.com/playlist?list=PLT-x63ZLzZDJceE9OoJ2GUaBfr2NEoUZR'],
    ['another host', 'https://example.com/playlist?list=PLT-x63ZLzZDJceE9OoJ2GUaBfr2NEoUZR'],
    ['a look-alike host', 'https://www.youtube.com.evil.test/playlist?list=PLT-x63ZLzZDJceE9OoJ2GUaBfr2NEoUZR'],
    ['a short-link host', 'https://youtu.be/playlist?list=PLT-x63ZLzZDJceE9OoJ2GUaBfr2NEoUZR'],
    ['music.youtube.com', 'https://music.youtube.com/playlist?list=PLT-x63ZLzZDJceE9OoJ2GUaBfr2NEoUZR'],
    ['a watch link', 'https://www.youtube.com/watch?v=abcdefghijk&list=PLT-x63ZLzZDJceE9OoJ2GUaBfr2NEoUZR'],
    ['an extra parameter', 'https://www.youtube.com/playlist?list=PLT-x63ZLzZDJceE9OoJ2GUaBfr2NEoUZR&si=abc'],
    ['no list parameter', 'https://www.youtube.com/playlist'],
    ['a different only parameter', 'https://www.youtube.com/playlist?v=PLT-x63ZLzZDJceE9OoJ2GUaBfr2NEoUZR'],
    ['a repeated list parameter', 'https://www.youtube.com/playlist?list=PLT-x63ZLzZDJceE9OoJ2GUaBfr2NEoUZR&list=PLT-x63ZLzZDLYKzRqLenHPIa4z8IqCIEm'],
    ['a fragment', 'https://www.youtube.com/playlist?list=PLT-x63ZLzZDJceE9OoJ2GUaBfr2NEoUZR#x'],
    ['a login', 'https://user:pw@www.youtube.com/playlist?list=PLT-x63ZLzZDJceE9OoJ2GUaBfr2NEoUZR'],
    ['a port', 'https://www.youtube.com:8443/playlist?list=PLT-x63ZLzZDJceE9OoJ2GUaBfr2NEoUZR'],
    ['a bad playlist id', 'https://www.youtube.com/playlist?list=a%20b'],
    ['a javascript link', 'javascript:alert(1)'],
    ['not a link', 'my playlist'],
    ['a leading space', ' https://www.youtube.com/playlist?list=PLT-x63ZLzZDJceE9OoJ2GUaBfr2NEoUZR'],
    ['a trailing newline', 'https://www.youtube.com/playlist?list=PLT-x63ZLzZDJceE9OoJ2GUaBfr2NEoUZR\n'],
    ['more than 200 characters', `https://www.youtube.com/playlist?list=${'A'.repeat(MAX_PLAYLIST_URL_LENGTH)}`],
    ['a number', 12],
  ])('refuses %s', (_n, u) => expect(playlistUrlProblem(u as string)).toEqual(expect.any(String)));
});

describe('playlist in the catalogue', () => {
  it('the four choreography products carry the four playlists the client gave', () => {
    expect(choreos.map((p) => p.sku).sort()).toEqual(Object.keys(PLAYLISTS).sort());
    for (const p of choreos) expect(p.playlistUrl, p.sku).toBe(PLAYLISTS[p.sku]);
  });

  it('no other product has one, and playlistFor only answers for a choreography product', () => {
    for (const p of products.filter((x) => x.kind !== 'choreography')) {
      expect(p.playlistUrl, p.sku).toBeUndefined();
      expect(playlistFor(p)).toBeNull();
    }
    // Even if a package carried the field by mistake it would not be delivered.
    expect(playlistFor({ kind: 'package', playlistUrl: PLAYLISTS['the-prize-choreography-video'] })).toBeNull();
    expect(playlistFor(choreos[0])).toBe(choreos[0].playlistUrl);
    expect(playlistFor(undefined)).toBeNull();
  });

  describe('build validation', () => {
    const edit = (sku: string, mutate: (text: string) => string, run: (dir: string) => void) => {
      const dir = mkdtempSync(join(tmpdir(), 'playlist-'));
      try {
        cpSync(join(root, 'content'), join(dir, 'content'), { recursive: true });
        const f = join(dir, 'content/products', `${sku}.md`);
        writeFileSync(f, mutate(readFileSync(f, 'utf8')));
        run(dir);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    };
    const prize = 'the-prize-choreography-video';
    const pkgSku = pkg.sku;

    it('a valid playlist on a choreography product builds', () => {
      edit(prize, (t) => t, (dir) => expect((buildCatalogue(dir) as Catalogue).products[prize].playlistUrl).toBe(PLAYLISTS[prize]));
    });

    it('an empty or missing playlist builds (it is optional)', () => {
      edit(prize, (t) => t.replace(/^playlistUrl:.*\n/m, ''), (dir) => expect('playlistUrl' in (buildCatalogue(dir) as Catalogue).products[prize]).toBe(false));
      edit(prize, (t) => t.replace(/^playlistUrl:.*$/m, 'playlistUrl: ""'), (dir) => expect('playlistUrl' in (buildCatalogue(dir) as Catalogue).products[prize]).toBe(false));
    });

    it('a playlist on a package, perusal or licence product is a build error', () => {
      edit(pkgSku, (t) => t.replace(/^files:/m, `playlistUrl: "${PLAYLISTS[prize]}"\nfiles:`), (dir) =>
        expect(() => buildCatalogue(dir)).toThrow(new RegExp(`${pkgSku}\\.md: playlistUrl is only allowed on a product of kind "choreography"`)));
      edit(perusal.sku, (t) => t.replace(/^name:/m, `playlistUrl: "${PLAYLISTS[prize]}"\nname:`), (dir) =>
        expect(() => buildCatalogue(dir)).toThrow(/playlistUrl is only allowed/));
    });

    it.each([
      ['http', 'http://www.youtube.com/playlist?list=PLT-x63ZLzZDJRXzF73TBcJL2G64_V3Bi7', /must start with https/],
      ['another site', 'https://vimeo.com/playlist?list=PLT-x63ZLzZDJRXzF73TBcJL2G64_V3Bi7', /youtube\.com/],
      ['a watch link', 'https://www.youtube.com/watch?v=abcdefghijk', /playlist address/],
      ['an extra parameter', 'https://www.youtube.com/playlist?list=PLT-x63ZLzZDJRXzF73TBcJL2G64_V3Bi7&si=1', /only the list parameter/],
      ['over 200 characters', `https://www.youtube.com/playlist?list=${'A'.repeat(200)}`, /200 characters/],
    ])('a bad playlist (%s) is a build error naming the file', (_n, bad, why) => {
      edit(prize, (t) => t.replace(/^playlistUrl:.*$/m, `playlistUrl: "${bad}"`), (dir) =>
        expect(() => buildCatalogue(dir)).toThrow(new RegExp(`${prize}\\.md: playlistUrl .*`)));
      edit(prize, (t) => t.replace(/^playlistUrl:.*$/m, `playlistUrl: "${bad}"`), (dir) =>
        expect(() => buildCatalogue(dir)).toThrow(why));
    });
  });
});

describe('emails: rendering', () => {
  const base = {
    orderId: 'ord_1', musical: 'The Prize', school: 'Test Primary School', licence: null,
    links: [{ label: 'Choreography.pdf', url: 'https://shop.example.test/dl/abc' }],
    linksExpireAt: '2026-12-23T01:02:03.000Z', invoiceUrl: null as string | null,
  };
  const url = PLAYLISTS['the-prize-choreography-video'];

  it('the buyer email has a clear labelled link and a short note, before the download links', () => {
    const b = renderBuyerEmail({ ...base, playlistUrl: url });
    expect(b.text).toContain(`- ${LABEL}: ${url}`);
    expect(b.text).toContain(EMAIL_TEXT.buyerPlaylistNote);
    expect(b.html).toContain(`<a href="${url}"`);
    expect(b.html).toContain(`>${LABEL}</a>`);
    for (const out of [b.text, b.html]) {
      expect(out.indexOf(url)).toBeGreaterThan(-1);
      expect(out.indexOf(url)).toBeLessThan(out.indexOf('https://shop.example.test/dl/abc'));
    }
    expect(b.text.indexOf(EMAIL_TEXT.buyerPlaylistNote)).toBeLessThan(b.text.indexOf('Your download links are below'));
  });

  it('without a playlist nothing about one appears', () => {
    for (const b of [renderBuyerEmail(base), renderBuyerEmail({ ...base, playlistUrl: null }), renderResendEmail(base)]) {
      expect(b.text).not.toContain(LABEL);
      expect(b.text).not.toContain('youtube');
      expect(b.html).not.toContain('youtube');
    }
  });

  it('the editor can reword the label and the note; empty uses the defaults', () => {
    const b = renderBuyerEmail({ ...base, playlistUrl: url }, { buyerPlaylistLabel: 'Open the videos', buyerPlaylistNote: 'Here they are.' });
    expect(b.text).toContain(`- Open the videos: ${url}`);
    expect(b.text).toContain('Here they are.');
    expect(b.text).not.toContain(LABEL);
    const d = renderBuyerEmail({ ...base, playlistUrl: url }, { buyerPlaylistLabel: '  ', buyerPlaylistNote: null });
    expect(d.text).toContain(`- ${LABEL}: ${url}`);
    expect(d.text).toContain(EMAIL_TEXT.buyerPlaylistNote);
  });

  it('the resend email puts the playlist before the links, the owner email shows it as a row', () => {
    const r = renderResendEmail({ ...base, playlistUrl: url });
    expect(r.text).toContain(`- ${LABEL}: ${url}`);
    expect(r.text.indexOf(url)).toBeLessThan(r.text.indexOf('https://shop.example.test/dl/abc'));
    const o = renderOwnerEmail({
      orderId: 'o1', musical: 'The Prize', productName: 'The Prize - Choreography Videos', school: 'S', buyerEmail: 'b@x.test',
      performances: 1, datesAndVenue: null, amountCents: 10000, catalogueTotalCents: 10000, licence: null, paymentUrl: null, playlistUrl: url,
    });
    expect(o.text).toContain(`${EMAIL_TEXT.labels.playlist}: ${url}`);
    expect(renderOwnerEmail({
      orderId: 'o1', musical: 'M', productName: 'P', school: 'S', buyerEmail: 'b@x.test', performances: 1, datesAndVenue: null,
      amountCents: 1, catalogueTotalCents: 1, licence: null, paymentUrl: null,
    }).text).not.toContain(EMAIL_TEXT.labels.playlist);
  });

  it('only an https link is made clickable', () => {
    const b = renderBuyerEmail({ ...base, playlistUrl: 'javascript:alert(1)' });
    expect(b.html).not.toContain('href="javascript');
  });
});

// ------------------------------------------------- delivery through fulfilment and resend

let db: D1Database;
let r2: any;
let dispose: () => Promise<void>;
beforeAll(async () => {
  const proxy = await getPlatformProxy<{ DB: any; DELIVERABLES: any }>({ persist: false });
  db = proxy.env.DB;
  r2 = proxy.env.DELIVERABLES;
  dispose = proxy.dispose;
}, 60000);
afterAll(async () => { await dispose?.(); });

interface Sent { headers: Record<string, string>; body: any }
let sent: Sent[] = [];
beforeEach(async () => {
  await resetDb(db);
  sent = [];
  vi.stubGlobal('fetch', (async (_url: unknown, init: RequestInit) => {
    sent.push({ headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify({ id: 'em_1' }), { status: 200 });
  }) as unknown as typeof fetch);
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const ENV = {
  DOWNLOAD_SIGNING_KEY: 'test-signing-key-0123456789abcdef-not-real', SITE_URL: 'https://shop.example.test',
  RESEND_API_KEY: 're_test_fake_key', OWNER_EMAIL: 'owner@example.test',
};

async function paidOrder(id: string, p: { sku: string; kind: string; unitAmount: number }): Promise<OrderRow> {
  await createPendingOrder(db, {
    id, stripeSessionId: `cs_test_${id}`, customerEmail: 'buyer@example.com', schoolName: 'Test Primary School',
    performances: p.kind === 'package' ? 2 : 1, items: [{ sku: p.sku, quantity: 1, unitAmount: p.unitAmount }], amountTotal: p.unitAmount,
  } as any);
  await db.prepare(`UPDATE orders SET status = 'paid', stripe_payment_intent_id = 'pi_test_1' WHERE id = ?`).bind(id).run();
  return (await db.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first()) as OrderRow;
}

const ctx = (): FulfilmentContext => ({
  db, catalogue, steps: fulfilmentSteps, env: { ...ENV, DELIVERABLES: r2 }, now: () => NOW,
  event: { id: 'evt_1', type: 'checkout.session.completed' },
  session: { invoice: 'in_test_1', livemode: false } as any,
  stripe: { invoices: { retrieve: async () => ({ hosted_invoice_url: 'https://invoice.stripe.com/i/test_1' }) } } as any,
});

describe('emails: delivery', () => {
  for (const choreo of choreos) {
    it(`${choreo.sku}: the buyer email has the playlist before the download links; the owner email shows it`, async () => {
      await r2.put(`products/${choreo.sku}/Choreography.pdf`, new TextEncoder().encode('%PDF choreography'));
      const order = await paidOrder(`ord_${choreo.sku}`.slice(0, 40), choreo);
      expect((await fulfilOrder(order, ctx())).outcome).toBe('fulfilled');
      const [buyer, owner] = sent;
      const url = PLAYLISTS[choreo.sku];
      expect(buyer.body.to).toEqual(['buyer@example.com']);
      expect(buyer.body.text).toContain(`- ${LABEL}: ${url}`);
      expect(buyer.body.html).toContain(`href="${url}"`);
      const link = buyer.body.text.indexOf('https://shop.example.test/dl/');
      expect(link).toBeGreaterThan(-1);
      expect(buyer.body.text.indexOf(url)).toBeLessThan(link);
      expect(buyer.body.text).toContain('Choreography.pdf'); // the uploaded PDFs still follow
      expect(owner.body.to).toEqual(['owner@example.test']);
      expect(owner.body.text).toContain(`Choreography playlist: ${url}`);
      // The playlist of one product never goes out with another.
      for (const [sku, other] of Object.entries(PLAYLISTS)) if (sku !== choreo.sku) expect(buyer.body.text + owner.body.text).not.toContain(other);
    });
  }

  it('a package purchase and a perusal purchase get nothing new', async () => {
    for (const p of [pkg, perusal]) {
      sent = [];
      await resetDb(db);
      const order = await paidOrder(`ord_${p.kind}`, p);
      if (p.kind === 'perusal') await db.prepare('UPDATE orders SET perusal_musical = ? WHERE id = ?').bind(p.perusalScripts?.[0]?.musical ?? null, order.id).run();
      await fulfilOrder((await db.prepare('SELECT * FROM orders WHERE id = ?').bind(order.id).first()) as OrderRow, {
        ...ctx(), steps: fulfilmentSteps.filter((s) => s.name !== 'perusal-credit'), // the credit code needs Stripe; not under test here
      });
      expect(sent.length).toBeGreaterThanOrEqual(2);
      for (const m of sent) {
        expect(m.body.text, p.kind).not.toContain('youtube');
        expect(m.body.html, p.kind).not.toContain('youtube');
        expect(m.body.text, p.kind).not.toContain(LABEL);
        expect(m.body.text, p.kind).not.toContain('Choreography playlist');
      }
    }
  });

  it('a choreography product with no playlist set sends the usual email (links only)', async () => {
    const bare = { ...catalogue, products: { ...catalogue.products, [choreos[0].sku]: { ...choreos[0], playlistUrl: undefined } } } as Catalogue;
    const order = await paidOrder('ord_bare', choreos[0]);
    await fulfilOrder(order, { ...ctx(), catalogue: bare });
    expect(sent[0].body.text).not.toContain('youtube');
    expect(sent[0].body.text).not.toContain(LABEL);
  });

  it('the resend email (admin resend and the order console) carries the playlist before the links', async () => {
    const choreo = choreos[0];
    const order = await paidOrder('ord_resend', choreo);
    const env = { DB: db, DELIVERABLES: r2, ...ENV } as any;
    const args = {
      order, product: choreo, to: 'new@example.com', links: [{ label: 'Choreography.pdf', url: 'https://shop.example.test/dl/x' }],
      expiresAt: '2026-12-23T01:02:03.000Z', requestedBy: 'admin', env,
    };
    await createSendLinks({ catalogue, now: () => NOW })(args);
    const url = PLAYLISTS[choreo.sku];
    expect(sent[0].body.text).toContain(`- ${LABEL}: ${url}`);
    expect(sent[0].body.text.indexOf(url)).toBeLessThan(sent[0].body.text.indexOf('https://shop.example.test/dl/x'));

    sent = [];
    const order2 = await paidOrder('ord_resend2', pkg);
    await createSendLinks({ catalogue, now: () => NOW })({ ...args, order: order2, product: pkg });
    expect(sent[0].body.text).not.toContain('youtube');
  });
});

// ----------------------------------------------------------------- privacy filter

describe('the private-field filter (the playlist never reaches a page or an island)', () => {
  const doc = {
    name: 'The Prize - Choreography Videos', playlistUrl: PLAYLISTS['the-prize-choreography-video'],
    musical: { title: 'The Prize', playlistUrl: 'https://www.youtube.com/playlist?list=NESTEDNESTEDNESTED' },
    list: [{ playlistUrl: 'x', keep: 1 }, 3, null],
  };

  it('removes playlistUrl at every depth and keeps everything else', () => {
    expect(PRIVATE_FIELDS).toContain('playlistUrl');
    const clean = withoutPrivateFields(doc);
    expect(JSON.stringify(clean)).not.toContain('youtube');
    expect(JSON.stringify(clean)).not.toContain('playlistUrl');
    expect(clean).toEqual({ name: doc.name, musical: { title: 'The Prize' }, list: [{ keep: 1 }, 3, null] });
    expect(doc.playlistUrl).toBeTruthy(); // a copy: the input is not changed
  });

  it('publicData also maps asset URLs', () => {
    expect(publicData({ image: 'https://assets.tina.io/x/p.jpg', playlistUrl: 'x' })).toEqual({ image: '/uploads/p.jpg' });
  });

  it('the editor has the new OPTIONAL fields (product playlist, two email lines, the buy panel note)', () => {
    const products = readFileSync(join(root, 'tina/collections/products.ts'), 'utf8');
    expect(products).toMatch(/text\('playlistUrl'/);
    expect(products).not.toMatch(/playlistUrl[^\n]*required/);
    const settings = readFileSync(join(root, 'tina/collections/settings.ts'), 'utf8');
    for (const k of ['buyerPlaylistLabel', 'buyerPlaylistNote', 'bankTransferInvoiceNote', 'licenceNote']) {
      expect(settings, k).toMatch(new RegExp(`'${k}'`));
      expect(settings, k).not.toMatch(new RegExp(`'${k}'[^\\n]*required`));
    }
  });

  it('the data loaders and the Tina request wrapper use it (no page can read the field)', () => {
    const data = readFileSync(join(root, 'src/lib/data.ts'), 'utf8');
    expect(data).not.toMatch(/localAssets\(/);
    expect(data.match(/publicData\(/g)?.length).toBe(6);
    const req = readFileSync(join(root, 'src/lib/tina-request.ts'), 'utf8');
    expect(req).toMatch(/tinaRequest\(stripped, options\)/);
  });
});
