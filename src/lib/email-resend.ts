// The `sendLinks` hook for POST /api/admin/resend (C-06): a short "your
// download links" email with fresh links and the stored licence attached.
import { getCatalogue, type Catalogue } from './catalogue';
import { playlistFor } from './playlist';
import { getLicence } from './db';
import { emailSettingsOf, renderCartResendEmail, renderResendEmail, sendEmail, type EmailAttachment, type EmailEnv } from './email';
import { licencePdfKey, licencePdfKeyFor, perusalEntry } from './links';
import type { R2Bucket } from './r2';
import type { SendLinksArgs } from './resend-handler';

async function storedLicencePdf(env: { DELIVERABLES?: R2Bucket }, key: string): Promise<Uint8Array | null> {
  const obj = await env.DELIVERABLES?.get(key);
  if (!obj || !('body' in obj) || !obj.body) return null;
  return new Uint8Array(await new Response(obj.body as ReadableStream).arrayBuffer());
}

export function createSendLinks(deps: { catalogue?: Catalogue; now?: () => Date } = {}) {
  return async (args: SendLinksArgs): Promise<void> => {
    const { order, product, to, links, expiresAt } = args;
    const env = args.env as unknown as EmailEnv & { DELIVERABLES?: R2Bucket };
    const catalogue = deps.catalogue ?? getCatalogue();
    const { emails, contactEmail } = emailSettingsOf(catalogue);
    const minute = (deps.now?.() ?? new Date()).toISOString().slice(0, 16);
    // The recipient is part of the key: re-sending within the minute to a corrected address must not be deduplicated away.
    const idempotencyKey = `${order.id}:resend:${to.toLowerCase()}:${minute}`;

    if (args.lines && args.lines.length > 1) {
      // C-20: an order of several products: a section per product, each stored licence attached (as for one product,
      // a licence is mentioned only when its PDF is in R2).
      const attachments: EmailAttachment[] = [];
      const items = [];
      for (const { line, links: lineLinks } of args.lines) {
        const key = line.licence ? licencePdfKeyFor(order.id, line.licence.licence_number) : null;
        const pdf = key ? await storedLicencePdf(env, key) : null;
        const licence = pdf && line.licence ? { number: line.licence.licence_number, expiresAt: line.licence.expires_at } : null;
        if (pdf && licence) attachments.push({ filename: `${licence.number}.pdf`, content: pdf, contentType: 'application/pdf' });
        items.push({
          productName: line.product.name, musical: line.product.musicalTitle,
          performances: line.product.kind === 'package' ? line.licence?.performances ?? line.performances : null,
          licence, perusalMusical: perusalEntry(line.product, line.musical)?.musicalTitle ?? null,
          playlistUrl: playlistFor(line.product), links: lineLinks,
        });
      }
      const mail = renderCartResendEmail({
        orderId: order.id, school: order.school_name, items, linksExpireAt: expiresAt,
      }, emails);
      await sendEmail(env, {
        to, subject: mail.subject, html: mail.html, text: mail.text, replyTo: contactEmail || undefined, attachments,
      }, { idempotencyKey });
      return;
    }

    const key = licencePdfKey(order);
    const pdf = key ? await storedLicencePdf(env, key) : null;
    const row = order.licence_number ? await getLicence(args.env.DB, order.licence_number) : null;
    const licence = pdf && order.licence_number && row
      ? { number: order.licence_number, expiresAt: row.expires_at } : null;
    const mail = renderResendEmail({
      orderId: order.id, musical: product.musicalTitle || product.name, school: order.school_name,
      licence, links, linksExpireAt: expiresAt, playlistUrl: playlistFor(product),
    }, emails);
    const attachments: EmailAttachment[] = pdf && licence
      ? [{ filename: `${licence.number}.pdf`, content: pdf, contentType: 'application/pdf' }] : [];
    await sendEmail(env, {
      to, subject: mail.subject, html: mail.html, text: mail.text, replyTo: contactEmail || undefined, attachments,
    }, { idempotencyKey });
  };
}
