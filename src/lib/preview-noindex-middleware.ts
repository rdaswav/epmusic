// Preview builds only (S-04p): marks every response the Worker itself serves (/api/*, /dl/*,
// /tina-island/*) with `X-Robots-Tag: noindex, nofollow`. Static assets get the same header from
// `_headers`. This file is registered by scripts/lib/preview.mjs, and only when isPreviewBuild()
// is true, so a production build does not contain it.
import type { MiddlewareHandler } from 'astro';

export const NOINDEX_VALUE = 'noindex, nofollow';

export const onRequest: MiddlewareHandler = async (_context, next) => {
  const res = await next();
  // Response headers can be immutable (a proxied asset); copy rather than mutate.
  const headers = new Headers(res.headers);
  headers.set('X-Robots-Tag', NOINDEX_VALUE);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
};
