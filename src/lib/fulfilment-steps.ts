// The ordered fulfilment steps the webhook runs after payment. Each task adds
// its step here, in this order:
//   C-05 licence PDF       (repeatable: builds the PDF into job.outputs and
//                           stores it in R2 at links.licencePdfKey(order))
//   C-04 download-links    (repeatable: signs fresh links into job.outputs.downloadLinks)
//   C-06 links and emails  (side effect: recorded once sent)
//   C-07 perusal credit and amended licence (side effect)
// The interface is FulfilmentStep in ./fulfilment.ts.
import type { FulfilmentJob, FulfilmentStep } from './fulfilment';
import type { Catalogue } from './catalogue';
import { renderLicencePdf, type LicencePdfInput } from './licence-pdf';
import type { R2Bucket } from './r2';
import { licencePdfKey, linkExpiry, signDownloadLinks, type DownloadLink, type LinkEnv } from './links';

/** What download-links puts in job.outputs (read by C-06). */
export interface DownloadLinkOutputs {
  downloadLinks: DownloadLink[];
  /** ISO-8601 UTC expiry shared by every link in this run. */
  downloadLinksExpireAt: string;
}

/**
 * Signs one link per catalogue file of the order's main product, plus the
 * licence PDF. Repeatable: no side effect, so every run (including a retry
 * after a later step failed) hands C-06 freshly signed links. Throws when the
 * signing key, lifetime or SITE_URL is missing, so the webhook returns 500 and
 * Stripe retries instead of the order being marked fulfilled without links.
 *
 * C-05 hook: if C-05 sets job.outputs.licencePdfKey to licencePdfKey(order)
 * after storing the PDF, the link is included without an R2 lookup; otherwise
 * it is included when the object exists in DELIVERABLES.
 */
export const downloadLinksStep: FulfilmentStep = {
  name: 'download-links',
  repeatable: true,
  async run(job: FulfilmentJob) {
    const env = job.ctx.env as LinkEnv;
    const now = job.ctx.now?.() ?? new Date();
    const lic = licencePdfKey(job.order);
    const stored = lic !== null && job.outputs.licencePdfKey === lic ? true : undefined;
    const links = await signDownloadLinks(job.order, job.product, env, now, {
      licencePdf: stored,
      log: (f) => job.ctx.log?.({ orderId: job.order.id, step: 'download-links', ...f }),
    });
    const out: DownloadLinkOutputs = {
      downloadLinks: links,
      downloadLinksExpireAt: new Date(linkExpiry(env, now) * 1000).toISOString(),
    };
    Object.assign(job.outputs, out);
  },
};

// ---------------------------------------------------------------- licence-pdf

type WritableBucket = R2Bucket & {
  put(key: string, value: Uint8Array, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
};
type AssetsBinding = { fetch(req: Request): Promise<Response> };

/** Musical title for a licence: the product's own, else any product of the same musical slug. */
function musicalTitleFor(job: FulfilmentJob): string {
  if (job.product.musicalTitle) return job.product.musicalTitle;
  const slug = job.licence?.musical_slug;
  if (!slug) return '';
  const p = Object.values(job.ctx.catalogue.products).find((x) => x.musical === slug && x.musicalTitle);
  return p?.musicalTitle ?? '';
}

/**
 * The conditions printed on the licence: the product's own, else those of the
 * licence product (packages hold only a summary today; the full conditions
 * live on the Additional Performing Rights Licence product). Always verbatim.
 */
export function conditionsFor(product: { conditions?: string[] }, catalogue: Catalogue): string[] {
  if (product.conditions?.length) return product.conditions;
  const lic = Object.values(catalogue.products).find((p) => p.kind === 'licence' && p.conditions?.length);
  return lic?.conditions ?? [];
}

/** Loads settings.licence.signature (an image path) from the ASSETS binding, else R2 at assets<path>. Null if unavailable. */
export async function loadSignature(
  path: string | undefined, env: Readonly<Record<string, unknown>>,
): Promise<LicencePdfInput['signature']> {
  const p = typeof path === 'string' ? path.trim() : '';
  const m = /\.(png|jpe?g)$/i.exec(p);
  if (!p.startsWith('/') || p.includes('..') || !m) return null;
  const format = m[1].toLowerCase() === 'png' ? 'png' : 'jpg';
  try {
    const assets = env.ASSETS as AssetsBinding | undefined;
    if (assets) {
      const res = await assets.fetch(new Request(`https://assets.invalid${p}`));
      if (res.ok) return { bytes: new Uint8Array(await res.arrayBuffer()), format };
    }
    const r2 = env.DELIVERABLES as R2Bucket | undefined;
    const obj = r2 ? await r2.get(`assets${p}`) : null;
    if (obj && 'body' in obj && obj.body) {
      return { bytes: new Uint8Array(await new Response(obj.body as ReadableStream).arrayBuffer()), format };
    }
  } catch { /* fall through: a signature line is printed instead */ }
  return null;
}

/**
 * Renders the Performing Rights Licence and stores it in R2 at
 * licencePdfKey(order) (the key /dl/ and download-links expect). Repeatable:
 * the same input gives the same bytes and the same key is overwritten. The
 * bytes go to job.outputs.licencePdf for the buyer email (C-06). Throws when
 * the bucket is missing so the webhook retries rather than fulfilling without
 * a licence.
 */
export const licencePdfStep: FulfilmentStep = {
  name: 'licence-pdf',
  repeatable: true,
  async run(job: FulfilmentJob) {
    const { licence, order, ctx } = job;
    if (!licence) return;
    const key = licencePdfKey(order);
    if (!key) throw new Error(`order ${order.id}: no storable licence key`);
    const bucket = ctx.env.DELIVERABLES as WritableBucket | undefined;
    if (!bucket || typeof bucket.put !== 'function') throw new Error('DELIVERABLES bucket is not bound');
    const cfg = ctx.catalogue.licence;
    const bytes = await renderLicencePdf({
      licenceNumber: licence.licence_number,
      musicalTitle: musicalTitleFor(job),
      schoolName: licence.school_name,
      performances: licence.performances,
      performanceDetails: order.performance_details,
      issuedAt: licence.issued_at,
      expiresAt: licence.expires_at,
      amendsLicenceNumber: licence.amends_licence_number ?? job.existingLicenceNumber,
      conditions: conditionsFor(job.product, ctx.catalogue),
      business: { legalName: ctx.catalogue.business.legalName, abn: ctx.catalogue.business.abn },
      options: {
        performanceCount: cfg.performanceCount, datesAndVenue: cfg.datesAndVenue,
        fillInsertNumber: cfg.fillInsertNumber === true, includedPerformances: cfg.includedPerformances,
      },
      signature: await loadSignature(cfg.signature, ctx.env),
    });
    await bucket.put(key, bytes, { httpMetadata: { contentType: 'application/pdf' } });
    job.outputs.licencePdfKey = key;
    job.outputs.licencePdf = bytes;
  },
};

export const fulfilmentSteps: readonly FulfilmentStep[] = [licencePdfStep, downloadLinksStep];
