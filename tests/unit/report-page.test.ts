import { describe, expect, it } from 'vitest';
import { REPORT_TEXT } from '../../src/lib/report-handler';
import {
  HANDLER_TEXT, isSitePath, messageKeyFor, prefillPage, REPORT_MAX_SCREENSHOT_BYTES, screenshotProblem, viewportOf,
} from '../../src/lib/report-page';

const ORIGIN = 'https://www.epmusic.com.au';

describe('report page: viewport field', () => {
  it('formats the window size the way the handler reads it', () => {
    expect(viewportOf(390, 844)).toBe('390x844');
    expect(viewportOf(1280.4, 719.6)).toBe('1280x720');
  });

  it('is empty when the size is not usable', () => {
    expect(viewportOf(0, 844)).toBe('');
    expect(viewportOf(9, 844)).toBe('');
    expect(viewportOf(NaN, 844)).toBe('');
    expect(viewportOf(390, 100000)).toBe('');
  });
});

describe('report page: pre-filled page', () => {
  it('takes a site path from ?page=', () => {
    expect(prefillPage('?page=/musicals/', '', ORIGIN)).toBe('/musicals/');
  });

  it('refuses ?page= values that are not paths on this site', () => {
    expect(prefillPage('?page=https://evil.example/', '', ORIGIN)).toBe('');
    expect(prefillPage('?page=//evil.example/', '', ORIGIN)).toBe('');
    expect(prefillPage('?page=/has space', '', ORIGIN)).toBe('');
  });

  it('falls back to the referrer when it is on the same site', () => {
    expect(prefillPage('', `${ORIGIN}/the-prize/?x=1`, ORIGIN)).toBe('/the-prize/?x=1');
  });

  it('ignores a referrer from another site, a bad URL, or the report page itself', () => {
    expect(prefillPage('', 'https://other.example/page', ORIGIN)).toBe('');
    expect(prefillPage('', 'not a url', ORIGIN)).toBe('');
    expect(prefillPage('', `${ORIGIN}/report`, ORIGIN)).toBe('');
    expect(prefillPage('', `${ORIGIN}/report/`, ORIGIN)).toBe('');
  });

  it('prefers ?page= over the referrer', () => {
    expect(prefillPage('?page=/blog/', `${ORIGIN}/musicals/`, ORIGIN)).toBe('/blog/');
  });

  it('is empty with neither', () => {
    expect(prefillPage('', '', ORIGIN)).toBe('');
  });

  it('isSitePath matches the handler rule for page', () => {
    expect(isSitePath('/')).toBe(true);
    expect(isSitePath('/a'.padEnd(301, 'a'))).toBe(false);
    expect(isSitePath('musicals')).toBe(false);
  });
});

describe('report page: screenshot check in the browser', () => {
  it('uses the 3 MB limit of the handler', () => {
    expect(REPORT_MAX_SCREENSHOT_BYTES).toBe(3 * 1024 * 1024);
  });

  it('refuses a file over 3 MB, and accepts one at exactly 3 MB', () => {
    expect(screenshotProblem({ size: REPORT_MAX_SCREENSHOT_BYTES + 1, type: 'image/png' })).toBe('tooLarge');
    expect(screenshotProblem({ size: REPORT_MAX_SCREENSHOT_BYTES, type: 'image/png' })).toBeNull();
  });

  it('refuses types the handler does not accept, whatever the size', () => {
    expect(screenshotProblem({ size: 10, type: 'application/pdf' })).toBe('notImage');
    expect(screenshotProblem({ size: 10, type: 'image/gif' })).toBe('notImage');
    expect(screenshotProblem({ size: 10, type: 'image/jpeg' })).toBeNull();
    expect(screenshotProblem({ size: 10, type: 'image/webp' })).toBeNull();
  });

  it('treats no file, or an empty one, as fine', () => {
    expect(screenshotProblem(null)).toBeNull();
    expect(screenshotProblem(undefined)).toBeNull();
    expect(screenshotProblem({ size: 0, type: '' })).toBeNull();
  });
});

describe('report page: which message to show', () => {
  it('handler texts match REPORT_TEXT exactly', () => {
    expect(HANDLER_TEXT.verification).toBe(REPORT_TEXT.verification);
    expect(HANDLER_TEXT.verificationDown).toBe(REPORT_TEXT.verificationDown);
    expect(HANDLER_TEXT.tooMany).toBe(REPORT_TEXT.tooMany);
    expect(HANDLER_TEXT.notSent).toBe(REPORT_TEXT.notSent);
    expect(HANDLER_TEXT.screenshotFailed).toBe(REPORT_TEXT.screenshotFailed);
    expect(HANDLER_TEXT.unavailable).toBe(REPORT_TEXT.unavailable);
  });

  it('uses the handler text when it sent one', () => {
    expect(messageKeyFor(400, REPORT_TEXT.verification)).toBe('verification');
    expect(messageKeyFor(503, REPORT_TEXT.verificationDown)).toBe('verificationDown');
    expect(messageKeyFor(500, REPORT_TEXT.screenshotFailed)).toBe('screenshotFailed');
    expect(messageKeyFor(500, REPORT_TEXT.unavailable)).toBe('unavailable');
  });

  it('falls back to the status code for validation and other errors', () => {
    expect(messageKeyFor(400, 'message is required')).toBe('invalid');
    expect(messageKeyFor(413, 'screenshot is too large')).toBe('tooLarge');
    expect(messageKeyFor(429, undefined)).toBe('tooMany');
    expect(messageKeyFor(503, undefined)).toBe('verificationDown');
    expect(messageKeyFor(502, REPORT_TEXT.notSent)).toBe('notSent');
    expect(messageKeyFor(500, '')).toBe('notSent');
  });
});
