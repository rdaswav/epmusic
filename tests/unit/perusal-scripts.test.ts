// C-14: perusal scripts delivered automatically for the chosen musical.
// Catalogue mapping validation, checkout musical choice, link key allowlist, emails, the buy-panel options
// and the stored choice (D1, Miniflare).
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import type { Catalogue, CatalogueProduct } from '../../src/lib/catalogue';
import { buildCheckout, CHECKOUT_TEXT, CheckoutInputError, parseCheckoutInput } from '../../src/lib/checkout';
import { handleCheckout } from '../../src/lib/checkout-handler';
import {
  createPendingOrder, getOrderById, markOrderPaid, updateOrderDetails, type D1Database, type OrderRow,
} from '../../src/lib/db';
import { renderBuyerEmail, renderOwnerEmail } from '../../src/lib/email';
import { downloadLinksStep } from '../../src/lib/fulfilment-steps';
import type { FulfilmentContext, FulfilmentJob } from '../../src/lib/fulfilment';
import {
  deliverableKeys, orderObjectKeys, perusalObjectKey, signDownloadLinks, verifyToken, LinkConfigError, type LinkEnv,
} from '../../src/lib/links';
import { perusalOptions, PERUSAL_MUSICAL_LABEL_DEFAULT } from '../../src/lib/perusal-options';
import { resetDb } from './helpers/d1';

vi.mock('../../src/lib/catalogue', () => ({ getCatalogue: () => { throw new Error('use deps.catalogue'); } }));

const root = resolve(__dirname, '../..');
const catalogue = buildCatalogue(root) as Catalogue;
const perusal = Object.values(catalogue.products).find((p) => p.kind === 'perusal')!;
const SKU = perusal.sku;
const TALENT = 'The Talent Show - Perusal Script.pdf';
const GROW = 'When I Grow Up - Perusal Script.pdf';
const opts = { siteUrl: 'https://example.test/', orderId: '11111111-1111-4111-8111-111111111111' };

const withProduct = (over: Partial<CatalogueProduct>): Catalogue => {
  const c = structuredClone(catalogue);
  Object.assign(c.products[SKU], over);
  return c;
};

// ------------------------------------------------------------------ catalogue mapping

describe('catalogue: perusalScripts mapping', () => {
  it('carries the five uploaded scripts from content, in buy-page order, with slug and title resolved', () => {
    expect(perusal.perusalScripts).toEqual([
      { musical: 'whenigrowup', musicalTitle: 'When I Grow Up', file: GROW },
      { musical: 'the-talent-show', musicalTitle: 'The Talent Show', file: TALENT },
      { musical: 'itsajungleoutthere', musicalTitle: "It's A Jungle Out There", file: "It's a Jungle Out There - Perusal Script.pdf" },
      { musical: 'the-prize', musicalTitle: 'The Prize', file: 'The Prize - Perusal Script.pdf' },
      { musical: 'christmasmusical', musicalTitle: 'The Christmas Story', file: 'The Christmas Story - Perusal Script.pdf' },
    ]);
    // Only perusal products carry a mapping.
    for (const p of Object.values(catalogue.products).filter((x) => x.kind !== 'perusal')) expect(p.perusalScripts).toBeUndefined();
  });

  function withContent(perusalYaml: string | null, run: (dir: string) => void) {
    const dir = mkdtempSync(join(tmpdir(), 'cat14-'));
    try {
      cpSync(join(root, 'content'), join(dir, 'content'), { recursive: true });
      if (perusalYaml !== null) {
        const f = join(dir, 'content/products', `${SKU}.md`);
        const src = readFileSync(f, 'utf8').replace(/perusalScripts:[\s\S]*?\nseo:/, `${perusalYaml}\nseo:`);
        writeFileSync(f, src);
      }
      run(dir);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  const entry = (m: string, f: string) => `  - musical: "content/musicals/${m}.md"\n    file: "${f}"`;

  it('is optional: no field means no mapping and no error', () => {
    withContent('', (dir) => {
      const c = buildCatalogue(dir) as Catalogue;
      expect(c.products[SKU].perusalScripts).toBeUndefined();
    });
  });

  it('accepts a full products/<sku>/ key as the file', () => {
    withContent(`perusalScripts:\n${entry('the-prize', `products/${SKU}/The Prize.pdf`)}`, (dir) => {
      expect((buildCatalogue(dir) as Catalogue).products[SKU].perusalScripts).toEqual([
        { musical: 'the-prize', musicalTitle: 'The Prize', file: `products/${SKU}/The Prize.pdf` },
      ]);
    });
  });

  it('rejects a musical that does not exist', () => {
    withContent(`perusalScripts:\n${entry('no-such-musical', 'A.pdf')}`, (dir) => {
      expect(() => buildCatalogue(dir)).toThrow(/perusalScripts\[0\]: musical file content\/musicals\/no-such-musical\.md does not exist/);
    });
  });

  it.each([
    ['a path leaving the folder', '../secret.pdf'],
    ['another sku\'s folder', 'products/other-sku/A.pdf'],
    ['an empty segment', 'a//b.pdf'],
    ['a backslash', 'a\\b.pdf'],
    ['an empty name', ' '],
  ])('rejects a file that is %s', (_n, file) => {
    withContent(`perusalScripts:\n${entry('the-prize', file)}`, (dir) => {
      expect(() => buildCatalogue(dir)).toThrow(/perusalScripts\[0\]: file .* is not a valid file name/);
    });
  });

  it('rejects the same musical twice and the same file twice (build error)', () => {
    withContent(`perusalScripts:\n${entry('the-prize', 'A.pdf')}\n${entry('the-prize', 'B.pdf')}`, (dir) => {
      expect(() => buildCatalogue(dir)).toThrow(/perusalScripts\[1\]: musical "the-prize" is listed twice/);
    });
    withContent(`perusalScripts:\n${entry('the-prize', 'A.pdf')}\n${entry('whenigrowup', `products/${SKU}/A.pdf`)}`, (dir) => {
      expect(() => buildCatalogue(dir)).toThrow(/perusalScripts\[1\]: file .* is listed twice/);
    });
  });

  it('rejects an entry without a musical, and a mapping on a product that is not a perusal', () => {
    withContent('perusalScripts:\n  - file: "A.pdf"', (dir) => {
      expect(() => buildCatalogue(dir)).toThrow(/perusalScripts\[0\]: needs a musical/);
    });
    withContent(null, (dir) => {
      const f = join(dir, 'content/products/the-prize-choreography-video.md');
      writeFileSync(f, readFileSync(f, 'utf8').replace(/^files:/m, `perusalScripts:\n${entry('the-prize', 'A.pdf')}\nfiles:`));
      expect(() => buildCatalogue(dir)).toThrow(/only allowed on a product of kind "perusal"/);
    });
  });
});

// ------------------------------------------------------------------ checkout

/** The answers every form post carries (C-17). */
const A = { school: 'Test Primary School', contactName: 'Jo Citizen', email: 'jo@school.example', state: 'vic', howHeard: 'google' };

describe('checkout: the musical choice', () => {
  const lines = (r: ReturnType<typeof buildCheckout>) => r.params.line_items as any[];

  it('a mapped musical gives the catalogue price, one item, the title as description and the slug in metadata', () => {
    const r = buildCheckout({ ...A, sku: SKU, musical: 'the-talent-show' }, catalogue, opts);
    expect(lines(r)).toHaveLength(1);
    expect(lines(r)[0].price_data).toEqual({
      currency: 'aud', unit_amount: perusal.unitAmount, product_data: { name: perusal.name, description: 'The Talent Show' },
    });
    expect(r.items).toEqual([{ sku: SKU, quantity: 1, unitAmount: perusal.unitAmount }]);
    expect(r.amountTotal).toBe(5000);
    expect(r.perusalMusical).toBe('the-talent-show');
    expect(r.params.metadata).toMatchObject({ sku: SKU, perusalMusical: 'the-talent-show', orderId: opts.orderId });
  });

  it('the second mapped musical works too', () => {
    expect(buildCheckout({ ...A, sku: SKU, musical: 'whenigrowup' }, catalogue, opts).perusalMusical).toBe('whenigrowup');
  });

  it('no Stripe custom fields are left (C-17 asks the questions on our page; no performances, no musical dropdown)', () => {
    const r = buildCheckout({ ...A, sku: SKU, musical: 'whenigrowup' }, catalogue, opts);
    expect(r.params.custom_fields).toBeUndefined();
  });

  it('a slug with no perusal file is refused', () => {
    for (const musical of ['not-a-musical', 'the-christmas-story']) {
      expect(() => buildCheckout({ ...A, sku: SKU, musical }, catalogue, opts)).toThrow(CHECKOUT_TEXT.musicalUnavailable);
    }
  });

  it('a missing or blank musical is refused', () => {
    expect(() => buildCheckout({ ...A, sku: SKU }, catalogue, opts)).toThrow(CHECKOUT_TEXT.chooseMusical);
    expect(() => buildCheckout({ ...A, sku: SKU, musical: '   ' }, catalogue, opts)).toThrow(CHECKOUT_TEXT.chooseMusical);
    expect(() => buildCheckout({ ...A, sku: SKU, musical: null }, catalogue, opts)).toThrow(CheckoutInputError);
  });

  it.each([
    'The Talent Show', 'THE-TALENT-SHOW', 'the-talent-show ; drop', '../the-talent-show', 'constructor', '__proto__',
    'toString', 'content/musicals/the-talent-show.md', 'the-talent-show.md', 'x'.repeat(200),
  ])('a tampered musical %j is refused', (musical) => {
    expect(() => buildCheckout({ ...A, sku: SKU, musical }, catalogue, opts)).toThrow(CheckoutInputError);
  });

  it('a non-string musical is never used (array, object, number)', () => {
    for (const musical of [['the-talent-show'], { a: 1 }, 7]) {
      expect(() => buildCheckout({ ...A, sku: SKU, musical }, catalogue, opts)).toThrow(CHECKOUT_TEXT.chooseMusical);
    }
  });

  it('ignores a request-supplied title, file, price and amount', () => {
    const r = buildCheckout({
      ...A, sku: SKU, musical: 'the-talent-show', musicalTitle: 'Free!', file: 'products/other/x.pdf', price: 1, unitAmount: 1, amount: 1, name: 'Free',
    }, catalogue, opts);
    expect(lines(r)[0].price_data).toMatchObject({ unit_amount: 5000, product_data: { name: perusal.name, description: 'The Talent Show' } });
    expect(JSON.stringify(r.params)).not.toContain('Free');
  });

  it('with no mapped musical the product is not available', () => {
    expect(() => buildCheckout({ ...A, sku: SKU, musical: 'the-talent-show' }, withProduct({ perusalScripts: [] }), opts)).toThrow('That product is not available.');
    expect(() => buildCheckout({ ...A, sku: SKU, musical: 'the-talent-show' }, withProduct({ perusalScripts: undefined }), opts)).toThrow('That product is not available.');
  });

  it('an entry whose file is not a safe key is not selectable', () => {
    const c = withProduct({ perusalScripts: [{ musical: 'the-talent-show', musicalTitle: 'The Talent Show', file: '../x.pdf' }] });
    expect(() => buildCheckout({ ...A, sku: SKU, musical: 'the-talent-show' }, c, opts)).toThrow('That product is not available.');
  });

  it('other products ignore a musical in the request and keep their field set', () => {
    for (const p of Object.values(catalogue.products).filter((x) => x.kind !== 'perusal')) {
      const without = buildCheckout({ ...A, sku: p.sku }, catalogue, opts);
      const withIt = buildCheckout({ ...A, sku: p.sku, musical: 'the-talent-show' }, catalogue, opts);
      expect(withIt.params).toEqual(without.params);
      expect(withIt.perusalMusical).toBeUndefined();
      expect((withIt.params.metadata as any).perusalMusical).toBeUndefined();
    }
  });

  it('parseCheckoutInput keeps only a slug-shaped musical', () => {
    expect(parseCheckoutInput({ sku: SKU, musical: ' whenigrowup ' }).musical).toBe('whenigrowup');
    expect(parseCheckoutInput({ sku: SKU }).musical).toBeUndefined();
  });
});

// ------------------------------------------------------------------ links

const ORDER_ID = 'ord_00000000-0000-4000-8000-0000000000c1';
const order = (over: Partial<OrderRow> = {}): OrderRow => ({
  id: ORDER_ID, stripe_session_id: 'cs_test_1', stripe_payment_intent_id: null, stripe_invoice_id: null, status: 'paid',
  customer_email: 'b@school.test', school_name: 'St Test', performances: 1, performance_details: null,
  items_json: JSON.stringify([{ sku: SKU, quantity: 1, unitAmount: 5000 }]), amount_total: 5000, currency: 'aud',
  licence_number: null, created_at: '2026-11-23T00:00:00.000Z', updated_at: '2026-11-23T00:00:00.000Z',
  perusal_musical: 'the-talent-show', ...over,
});
const env = (over: Partial<LinkEnv> = {}): LinkEnv => ({
  DOWNLOAD_SIGNING_KEY: 'test-signing-key-0123456789abcdef-not-real', SITE_URL: 'https://example.test', ...over,
});
const AT = new Date('2026-11-23T01:02:03.000Z');

describe('links: only the chosen perusal file', () => {
  it('perusalObjectKey maps a slug to the file key under the sku, else null', () => {
    expect(perusalObjectKey(perusal, 'the-talent-show')).toBe(`products/${SKU}/${TALENT}`);
    expect(perusalObjectKey(perusal, 'whenigrowup')).toBe(`products/${SKU}/${GROW}`);
    expect(perusalObjectKey(perusal, 'not-a-musical')).toBeNull();
    expect(perusalObjectKey(perusal, null)).toBeNull();
    expect(perusalObjectKey(perusal, 'constructor')).toBeNull();
    const pkg = Object.values(catalogue.products).find((p) => p.kind === 'package')!;
    expect(perusalObjectKey(pkg, 'the-talent-show')).toBeNull();
  });

  it('orderObjectKeys allows the chosen file only, never the other mapped file or the product files', async () => {
    const c = withProduct({ files: ['Extra.pdf'] });
    expect([...(await orderObjectKeys(order(), c))]).toEqual([`products/${SKU}/${TALENT}`]);
    expect([...(await orderObjectKeys(order({ perusal_musical: 'whenigrowup' }), c))]).toEqual([`products/${SKU}/${GROW}`]);
    expect((await orderObjectKeys(order(), c)).has(`products/${SKU}/${GROW}`)).toBe(false);
    expect((await orderObjectKeys(order(), c)).has(`products/${SKU}/Extra.pdf`)).toBe(false);
  });

  it('a recorded musical that is no longer mapped allows nothing; an old order without one keeps the product files', async () => {
    expect((await orderObjectKeys(order({ perusal_musical: 'not-a-musical' }), catalogue)).size).toBe(0);
    expect(await deliverableKeys(order({ perusal_musical: null }), withProduct({ files: ['Extra.pdf'] }).products[SKU])).toEqual([`products/${SKU}/Extra.pdf`]);
    expect((await orderObjectKeys(order({ perusal_musical: null }), catalogue)).size).toBe(0);
  });

  it('signs one link, for the chosen file, with the file name as label', async () => {
    const links = await signDownloadLinks(order(), perusal, env(), AT);
    expect(links).toHaveLength(1);
    expect(links[0].label).toBe(TALENT);
    const token = links[0].url.slice(links[0].url.indexOf('/dl/') + 4);
    const v = await verifyToken(token, env().DOWNLOAD_SIGNING_KEY, Math.floor(AT.getTime() / 1000));
    expect(v.ok && v.claims).toMatchObject({ orderId: ORDER_ID, key: `products/${SKU}/${TALENT}` });
    const grow = await signDownloadLinks(order({ perusal_musical: 'whenigrowup' }), perusal, env(), AT);
    expect(grow.map((l) => l.label)).toEqual([GROW]);
  });

  it('refuses to sign (so the webhook retries) when the chosen musical is no longer mapped', async () => {
    await expect(signDownloadLinks(order({ perusal_musical: 'not-a-musical' }), perusal, env(), AT)).rejects.toBeInstanceOf(LinkConfigError);
  });

  it('the download-links step puts the one link in the job outputs (used by the buyer email and resend)', async () => {
    const ctx = { env: env(), catalogue, steps: [], db: {} as never, event: { id: 'e', type: 't' }, now: () => AT } as unknown as FulfilmentContext;
    const job = { order: order(), product: perusal, items: [], licence: null, outputs: {}, ctx } as unknown as FulfilmentJob;
    await downloadLinksStep.run(job);
    expect((job.outputs.downloadLinks as { label: string }[]).map((l) => l.label)).toEqual([TALENT]);
  });
});

// ------------------------------------------------------------------ emails

describe('emails', () => {
  const links = [{ label: TALENT, url: 'https://example.test/dl/abc.def' }];
  const buyer = {
    orderId: ORDER_ID, musical: 'Perusal Scripts', school: 'St Test', licence: null, links,
    linksExpireAt: '2026-12-23T00:00:00.000Z', invoiceUrl: null, promoCode: 'PERUSAL-ABCD3469', promoAmountCents: 5000,
  };

  it('buyer email names the chosen musical, lists the one link and still has the credit code', () => {
    const m = renderBuyerEmail({ ...buyer, perusalMusical: 'The Talent Show' });
    expect(m.text).toContain('Perusal script for: The Talent Show');
    expect(m.text).toContain(`- ${TALENT}: https://example.test/dl/abc.def`);
    expect(m.text.match(/\/dl\//g)).toHaveLength(1);
    expect(m.text).toContain('PERUSAL-ABCD3469');
    expect(m.text).toContain('$50');
    expect(m.html).toContain('The Talent Show');
  });

  it('buyer email for any other order has no such row', () => {
    expect(renderBuyerEmail(buyer).text).not.toContain('Perusal script for');
  });

  it('owner email says which musical was chosen', () => {
    const owner = {
      orderId: ORDER_ID, musical: 'Perusal Scripts', productName: 'Perusal Scripts', school: 'St Test', buyerEmail: 'b@school.test',
      performances: 1, datesAndVenue: null, amountCents: 5000, catalogueTotalCents: 5000, licence: null, paymentUrl: null,
      promoIssued: 'PERUSAL-ABCD3469',
    };
    expect(renderOwnerEmail({ ...owner, perusalMusical: 'When I Grow Up' }).text).toContain('Perusal script for: When I Grow Up');
    expect(renderOwnerEmail(owner).text).not.toContain('Perusal script for');
  });
});

// ------------------------------------------------------------------ buy panel options

describe('buy panel options', () => {
  const doc = (slug: string | null, title: string | null, file: string | null) => ({ musical: slug ? { title, _sys: { filename: slug } } : null, file });

  it('lists only mapped musicals with a file, in order, without repeats', () => {
    const product = {
      kind: 'perusal',
      perusalScripts: [
        doc('the-talent-show', 'The Talent Show', TALENT), doc('whenigrowup', 'When I Grow Up', GROW),
        doc('whenigrowup', 'When I Grow Up', GROW), doc('the-prize', 'The Prize', ' '), doc(null, null, 'x.pdf'), null,
      ],
    };
    expect(perusalOptions(product)).toEqual([
      { slug: 'the-talent-show', title: 'The Talent Show' }, { slug: 'whenigrowup', title: 'When I Grow Up' },
    ]);
  });

  it('is empty for a product that is not a perusal, and for an empty or missing mapping', () => {
    expect(perusalOptions({ kind: 'package', perusalScripts: [doc('the-prize', 'The Prize', 'a.pdf')] })).toEqual([]);
    expect(perusalOptions({ kind: 'perusal', perusalScripts: [] })).toEqual([]);
    expect(perusalOptions({ kind: 'perusal' })).toEqual([]);
  });

  it('has a built-in label', () => {
    expect(PERUSAL_MUSICAL_LABEL_DEFAULT).toBe('Choose a musical');
  });
});

// ------------------------------------------------------------------ the stored choice (D1)

describe('the order records the choice once', () => {
  let db: D1Database;
  let dispose: () => Promise<void>;
  beforeAll(async () => {
    const proxy = await getPlatformProxy<{ DB: any }>({ persist: false });
    db = proxy.env.DB;
    dispose = proxy.dispose;
  }, 60000);
  afterAll(async () => { await dispose?.(); });
  beforeEach(async () => { await resetDb(db); });

  it('POST /api/checkout stores the validated slug on the pending order and sends it in the session metadata', async () => {
    const bodies: URLSearchParams[] = [];
    const fetchMock = (async (_u: unknown, init: any) => {
      bodies.push(new URLSearchParams(String(init.body)));
      return new Response(JSON.stringify({ id: 'cs_test_p1', object: 'checkout.session', url: 'https://checkout.stripe.com/c/pay/cs_test_p1' }),
        { status: 200, headers: { 'content-type': 'application/json', 'request-id': 'r' } });
    }) as unknown as typeof fetch;
    const run = (body: Record<string, string>) => handleCheckout(
      new Request('https://example.test/api/checkout', { method: 'POST', body: new URLSearchParams(body) }),
      { DB: db, STRIPE_SECRET_KEY: 'sk_test_fake', SITE_URL: 'https://example.test' }, { catalogue, fetch: fetchMock },
    );

    const bad = await run({ ...A, sku: SKU, musical: 'not-a-musical' });
    expect(bad.status).toBe(400);
    expect(await bad.text()).toBe(CHECKOUT_TEXT.musicalUnavailable);
    const missing = await run({ ...A, sku: SKU });
    expect(missing.status).toBe(400);
    expect(await missing.text()).toBe(CHECKOUT_TEXT.chooseMusical);
    expect(bodies).toHaveLength(0); // Stripe was never asked

    const ok = await run({ ...A, sku: SKU, musical: 'whenigrowup', amount: '1' });
    expect(ok.status).toBe(303);
    expect(bodies[0].get('metadata[perusalMusical]')).toBe('whenigrowup');
    expect(bodies[0].get('line_items[0][price_data][unit_amount]')).toBe('5000');
    const row = await db.prepare('SELECT * FROM orders WHERE stripe_session_id = ?').bind('cs_test_p1').first<OrderRow>();
    expect(row?.perusal_musical).toBe('whenigrowup');
  });

  it('a replayed or retried webhook (details, paid) cannot change it; an order without one stays null', async () => {
    const id = await createPendingOrder(db, {
      stripeSessionId: 'cs_test_p2', customerEmail: '', schoolName: '', performances: 1,
      items: [{ sku: SKU, quantity: 1, unitAmount: 5000 }], amountTotal: 5000, perusalMusical: 'the-talent-show',
    });
    for (let i = 0; i < 2; i++) {
      await updateOrderDetails(db, id, { customerEmail: 'b@school.test', schoolName: 'St Test', amountTotal: 5000, paymentIntentId: 'pi_1' });
      await markOrderPaid(db, 'cs_test_p2');
    }
    const row = await getOrderById(db, id);
    expect(row).toMatchObject({ status: 'paid', perusal_musical: 'the-talent-show' });

    const other = await createPendingOrder(db, {
      stripeSessionId: 'cs_test_p3', customerEmail: '', schoolName: '', performances: 1,
      items: [{ sku: 'the-prize-complete-musical-package', quantity: 1, unitAmount: 25000 }], amountTotal: 25000,
    });
    expect((await getOrderById(db, other))?.perusal_musical).toBeNull();
  });
});
