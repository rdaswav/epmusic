// The ordered fulfilment steps the webhook runs after payment. Each task adds
// its step here, in this order:
//   C-05 licence PDF       (repeatable: builds the PDF into job.outputs and
//                           stores it in R2 at links.licencePdfKey(order))
//   C-04 download-links    (repeatable: signs fresh links into job.outputs.downloadLinks)
//   C-06 links and emails  (side effect: recorded once sent)
//   C-07 perusal credit and amended licence (side effect)
// The interface is FulfilmentStep in ./fulfilment.ts.
import type { FulfilmentJob, FulfilmentStep } from './fulfilment';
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

export const fulfilmentSteps: readonly FulfilmentStep[] = [downloadLinksStep];
