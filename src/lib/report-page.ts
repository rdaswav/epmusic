// A-19: pure helpers for the /report form's browser script (no DOM, no Cloudflare imports, so the
// unit tests can run them). The limits mirror src/lib/report-handler.ts (C-13); a unit test checks
// that the handler texts below equal REPORT_TEXT there.

export const REPORT_MAX_SCREENSHOT_BYTES = 3 * 1024 * 1024;
export const REPORT_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const REPORT_PAGE_MAX = 300;

/** The handler's own response texts (copies of REPORT_TEXT in report-handler.ts; see report-page.test.ts). */
export const HANDLER_TEXT = {
  verification: 'Verification failed. Please try again.',
  verificationDown: 'Verification is not available right now. Please try again.',
  tooMany: 'Too many reports. Please try again later.',
  notSent: 'Your report could not be sent. Please try again.',
  screenshotFailed: 'The screenshot could not be saved. Please try again without it.',
  unavailable: 'Reports are not available right now.',
} as const;

export type ReportMessageKey = keyof typeof HANDLER_TEXT | 'invalid' | 'tooLarge' | 'notImage';

/** "390x844" for the hidden viewport field (the handler accepts 2 to 5 digits a side), or '' when the size is not usable. */
export function viewportOf(width: number, height: number): string {
  const w = Math.round(width);
  const h = Math.round(height);
  const ok = (n: number) => Number.isInteger(n) && n >= 10 && n <= 99999;
  return ok(w) && ok(h) ? `${w}x${h}` : '';
}

/** A path on this site: one leading slash, no spaces, at most 300 characters (the handler's rule for `page`). */
export function isSitePath(p: string): boolean {
  return p.length <= REPORT_PAGE_MAX && /^\/(?!\/)\S*$/.test(p);
}

/**
 * The value for the page field: `?page=` first, else the referrer's path when the referrer is on the same
 * origin. The report page itself is never suggested. '' when neither gives a usable path.
 */
export function prefillPage(search: string, referrer: string, origin: string): string {
  const fromQuery = (new URLSearchParams(search).get('page') ?? '').trim();
  if (isSitePath(fromQuery)) return fromQuery;
  if (referrer) {
    try {
      const u = new URL(referrer);
      const path = u.pathname + u.search;
      if (u.origin === origin && isSitePath(path) && u.pathname.replace(/\/$/, '') !== '/report') return path;
    } catch {
      // A referrer that is not a URL is ignored.
    }
  }
  return '';
}

export type ScreenshotProblem = 'notImage' | 'tooLarge' | null;

/** Checked in the browser before anything is sent. No file (or an empty one) is fine. */
export function screenshotProblem(
  file: { size: number; type: string } | null | undefined,
  maxBytes: number = REPORT_MAX_SCREENSHOT_BYTES,
): ScreenshotProblem {
  if (!file || file.size === 0) return null;
  if (!(REPORT_IMAGE_TYPES as readonly string[]).includes(file.type)) return 'notImage';
  return file.size > maxBytes ? 'tooLarge' : null;
}

/** Which page message to show for a failed post: the handler's text when it sent one, else the status code. */
export function messageKeyFor(status: number, error: string | null | undefined): ReportMessageKey {
  const known = (Object.keys(HANDLER_TEXT) as Array<keyof typeof HANDLER_TEXT>).find((k) => HANDLER_TEXT[k] === error);
  if (known) return known;
  if (status === 400) return 'invalid';
  if (status === 413) return 'tooLarge';
  if (status === 429) return 'tooMany';
  if (status === 503) return 'verificationDown';
  return 'notSent';
}
