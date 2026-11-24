// /dl/ links on the running Worker: expiry, tampering, refunds and what a token may reach.
import { describe, expect, it } from 'vitest';
import { signToken } from '../../src/lib/links';
import { makeEvent, buy, downloadLinks, postWebhook, skuOf, stack, startCheckout, tokenOf, worker } from './support/helpers';

const sign = (orderId: string, key: string, expOffsetSeconds: number, secret = stack().secrets.downloadKey) =>
  signToken({ orderId, key, exp: Math.floor(Date.now() / 1000) + expOffsetSeconds }, secret);
const get = (token: string, init?: RequestInit) => worker(`/dl/${token}`, init);

async function paidOrder() {
  const pkg = skuOf('package');
  const b = await buy({ sku: pkg.sku });
  const links = downloadLinks(b.buyerEmail!);
  return { b, pkg, links, key: `products/${pkg.sku}/Script.pdf` };
}

describe('link expiry (clock injected by signing with a past expiry)', () => {
  it('a link signed by the test with the Worker key works; the same link with an expiry in the past gives 403', async () => {
    const { b, key } = await paidOrder();
    expect((await get(await sign(b.order.id, key, 3600))).status).toBe(200);
    expect((await get(await sign(b.order.id, key, -1))).status).toBe(403);
    expect((await get(await sign(b.order.id, key, -86400 * 31))).status).toBe(403);
    // Expiry is checked before anything is learned about the order: same answer for an unknown order.
    expect((await get(await sign('no-such-order', key, -1))).status).toBe(403);
  });

  it('DOWNLOAD_LINK_DAYS drives the expiry of the links in the email', async () => {
    const { links } = await paidOrder();
    const exp = Buffer.from(tokenOf(links[0].url).split('.')[0].replace(/-/g, '+').replace(/_/g, '/'), 'base64').readUInt32BE(1);
    expect(exp - Date.now() / 1000).toBeGreaterThan((stack().secrets.downloadDays - 0.01) * 86400);
    expect(exp - Date.now() / 1000).toBeLessThan((stack().secrets.downloadDays + 0.01) * 86400);
  });
});

describe('tampered and misdirected links', () => {
  it('any change to a real link gives 403', async () => {
    const { links } = await paidOrder();
    const token = tokenOf(links[0].url);
    const [payload, sig] = token.split('.');
    const flip = (s: string, i: number) => s.slice(0, i) + (s[i] === 'A' ? 'B' : 'A') + s.slice(i + 1);
    for (const bad of [
      `${payload}.${flip(sig, 3)}`, // signature
      `${flip(payload, 10)}.${sig}`, // payload (order id or key)
      `${payload}.`, `.${sig}`, payload, `${token}x`, 'garbage', '', `${sig}.${payload}`,
    ]) {
      const r = await get(bad || 'x');
      expect(r.status, bad).toBe(403);
    }
  });

  it('a token signed with another key gives 403', async () => {
    const { b, key } = await paidOrder();
    expect((await get(await sign(b.order.id, key, 3600, 'another-signing-key-that-is-long-enough-0123456'))).status).toBe(403);
  });

  it('a valid signature cannot reach a file outside the order, nor a pending or missing order', async () => {
    const { b, pkg } = await paidOrder();
    const other = skuOf('package', (s) => s.sku !== pkg.sku);
    expect((await get(await sign(b.order.id, `products/${other.sku}/Script.pdf`, 3600))).status).toBe(403);
    expect((await get(await sign(b.order.id, `products/${pkg.sku}/../${other.sku}/Script.pdf`, 3600))).status).toBe(403);
    expect((await get(await sign(b.order.id, `licences/someone-else/EP-2026-0001.pdf`, 3600))).status).toBe(403);
    // Pending order: the checkout was started but not paid.
    const co = await startCheckout({ sku: pkg.sku });
    const pendingId = (await import('./support/helpers')).orderBySession(co.session.id).id;
    expect((await get(await sign(pendingId, `products/${pkg.sku}/Script.pdf`, 3600))).status).toBe(403);
    expect((await get(await sign('missing-order', `products/${pkg.sku}/Script.pdf`, 3600))).status).toBe(403);
  });

  it('only GET and HEAD are served, and responses are never cacheable', async () => {
    const { links } = await paidOrder();
    expect((await get(tokenOf(links[0].url), { method: 'POST', headers: { origin: stack().main.url } })).status).toBe(405);
    const r = await get(tokenOf(links[0].url));
    expect(r.headers.get('cache-control')).toBe('private, no-store');
    expect(r.headers.get('x-robots-tag')).toBe('noindex');
    await r.arrayBuffer();
  });
});

describe('refunds', () => {
  const refundEvent = (pi: string, amount: number, refunded: number) =>
    makeEvent('charge.refunded', { id: `ch_test_${pi}`, object: 'charge', payment_intent: pi, amount, amount_refunded: refunded, refunded: refunded >= amount, currency: 'aud' });

  it('a full refund turns a previously valid link into 410', async () => {
    const { b, links } = await paidOrder();
    const url = links[0].url;
    expect((await fetch(url)).status).toBe(200);
    const pi = b.order.stripe_payment_intent_id;
    expect(pi).toMatch(/^pi_test_/);
    expect((await postWebhook(refundEvent(pi, b.order.amount_total, b.order.amount_total))).status).toBe(200);
    const after = await fetch(url);
    expect(after.status).toBe(410);
    await after.arrayBuffer();
    // The licence PDF link is revoked too.
    const pdfLink = links.find((l) => l.label.endsWith('.pdf') && l.label.startsWith('EP-'))!;
    expect((await fetch(pdfLink.url)).status).toBe(410);
  });

  it('a partial refund leaves the links working', async () => {
    const { b, links } = await paidOrder();
    const pi = b.order.stripe_payment_intent_id;
    expect((await postWebhook(refundEvent(pi, b.order.amount_total, 1000))).status).toBe(200);
    expect((await fetch(links[0].url)).status).toBe(200);
  });
});
