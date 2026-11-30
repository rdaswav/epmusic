import { describe, expect, it } from 'vitest';
import {
  auditLine, changeKey, extensionOf, formatMelbourne, formatMoney, formatSize, isAllowedExtension, isRetryableStatus,
  isSafeHttpUrl, isSixDigitCode, isSongFolder, isValidFileName, looksLikeEmail, MANAGE_MAX_FILE_BYTES, MANAGE_MB,
  MANAGE_PART_BYTES, messageFrom, needsSignIn, ordersQuery, planParts, reportPreview, reportsQuery, helpLink, stepKey, titleFromSlug,
  uploadProblem, groupTiles, MANAGE_GROUPS,
} from '../../src/lib/manage-page';

describe('manage page: Sent reports and Home helpers', () => {
  it('shows the first 160 characters of a message, with an ellipsis only when it is cut', () => {
    expect(reportPreview('Short note')).toBe('Short note');
    expect(reportPreview(`  ${'a'.repeat(160)}  `)).toBe('a'.repeat(160));
    expect(reportPreview('a'.repeat(161))).toBe(`${'a'.repeat(160)}…`);
    expect(reportPreview(`${'b'.repeat(159)}😀x`)).toBe(`${'b'.repeat(159)}😀…`);
    expect(reportPreview(null)).toBe('');
    expect(reportPreview(undefined)).toBe('');
  });

  it('builds the reports query from the cursor only', () => {
    expect(reportsQuery(null)).toBe('');
    expect(reportsQuery('')).toBe('');
    expect(reportsQuery('W10')).toBe('?cursor=W10');
    expect(reportsQuery('a+b/c=')).toBe('?cursor=a%2Bb%2Fc%3D');
  });

  it('passes the Help address on only when it is a safe http or https link', () => {
    expect(helpLink('')).toBeNull();
    expect(helpLink('   ')).toBeNull();
    expect(helpLink(undefined)).toBeNull();
    expect(helpLink('javascript:alert(1)')).toBeNull();
    expect(helpLink('not a url')).toBeNull();
    expect(helpLink(' https://help.example.com/guide ')).toBe('https://help.example.com/guide');
  });
});

describe('manage page: song folder titles', () => {
  it('writes a folder slug as words for the heading', () => {
    expect(titleFromSlug('the-prize')).toBe('The Prize');
    expect(titleFromSlug('when-i-grow-up')).toBe('When I Grow Up');
    expect(titleFromSlug('single')).toBe('Single');
    expect(titleFromSlug('')).toBe('');
    expect(titleFromSlug('double--hyphen')).toBe('Double Hyphen');
  });
});
import { MANAGE_TEXT } from '../../src/lib/admin-auth';
import { FILES_TEXT } from '../../src/lib/manage-files';
import { ORDERS_TEXT } from '../../src/lib/manage-orders';
import manage from '../../content/pages/manage.json';

const MB = MANAGE_MB;

describe('manage page: sizes', () => {
  it('formats megabytes with one decimal place', () => {
    expect(formatSize(0)).toBe('0 MB');
    expect(formatSize(MB)).toBe('1.0 MB');
    expect(formatSize(25 * MB)).toBe('25.0 MB');
    expect(formatSize(12.34 * MB)).toBe('12.3 MB');
  });

  it('shows a tiny non-empty file as 0.1 MB rather than 0 MB', () => {
    expect(formatSize(1)).toBe('0.1 MB');
    expect(formatSize(-5)).toBe('0 MB');
    expect(formatSize(Number.NaN)).toBe('0 MB');
  });
});

describe('manage page: chunk planning', () => {
  it('plans a 25 MB file as 10, 10 and 5 MiB parts, numbered from 1, in order', () => {
    const parts = planParts(25 * MB);
    expect(parts.map((p) => p.partNumber)).toEqual([1, 2, 3]);
    expect(parts.map((p) => p.end - p.start)).toEqual([10 * MB, 10 * MB, 5 * MB]);
    expect(parts[0]!.start).toBe(0);
    expect(parts[1]!.start).toBe(10 * MB);
    expect(parts[2]!.end).toBe(25 * MB);
  });

  it('keeps a file under one part size as a single part', () => {
    expect(planParts(3 * MB)).toEqual([{ partNumber: 1, start: 0, end: 3 * MB }]);
  });

  it('has no parts for an empty or invalid file', () => {
    expect(planParts(0)).toEqual([]);
    expect(planParts(-1)).toEqual([]);
    expect(planParts(10.5)).toEqual([]);
  });

  it('uses the API part size by default and covers the whole file without gaps', () => {
    const size = 37 * MB + 123;
    const parts = planParts(size);
    expect(MANAGE_PART_BYTES).toBe(10 * MB);
    expect(parts[0]!.end - parts[0]!.start).toBe(MANAGE_PART_BYTES);
    for (let i = 1; i < parts.length; i++) expect(parts[i]!.start).toBe(parts[i - 1]!.end);
    expect(parts[parts.length - 1]!.end).toBe(size);
  });

  it('plans a 500 MB file in 50 parts, the most the API accepts', () => {
    expect(planParts(MANAGE_MAX_FILE_BYTES)).toHaveLength(50);
  });
});

describe('manage page: file names and types before sending', () => {
  it('accepts ordinary names and refuses what the API refuses', () => {
    expect(isValidFileName('The Prize - Script.pdf')).toBe(true);
    expect(isValidFileName('')).toBe(false);
    expect(isValidFileName('a'.repeat(201))).toBe(false);
    expect(isValidFileName('a/b.pdf')).toBe(false);
    expect(isValidFileName('a\\b.pdf')).toBe(false);
    expect(isValidFileName('..pdf')).toBe(false);
    expect(isValidFileName('.hidden.pdf')).toBe(false);
    expect(isValidFileName('_draft.pdf')).toBe(false);
    expect(isValidFileName('notes.pdf~')).toBe(false);
    expect(isValidFileName(' spaced.pdf')).toBe(false);
    expect(isValidFileName('bad\u0007.pdf')).toBe(false);
    expect(isValidFileName('evil‮gnp.pdf')).toBe(false);
  });

  it('reads the extension in lower case and compares it to the folder list', () => {
    expect(extensionOf('Song.MP3')).toBe('mp3');
    expect(extensionOf('noextension')).toBe('');
    expect(extensionOf('.pdf')).toBe('');
    expect(isAllowedExtension('script.pdf', ['pdf'])).toBe(true);
    expect(isAllowedExtension('script.docx', ['pdf'])).toBe(false);
  });

  it('accepts song folders of lower-case letters, digits and hyphens only', () => {
    expect(isSongFolder('the-prize')).toBe(true);
    expect(isSongFolder('2026-songs')).toBe(true);
    expect(isSongFolder('The Prize')).toBe(false);
    expect(isSongFolder('')).toBe(false);
    expect(isSongFolder('a/b')).toBe(false);
  });

  it('refuses a wrong type, a too large file (500 MB) and an empty file before anything is sent', () => {
    const pdf = ['pdf'];
    expect(uploadProblem({ name: 'x.exe', size: 1000 }, pdf)).toBe('type');
    expect(uploadProblem({ name: 'x.pdf', size: MANAGE_MAX_FILE_BYTES }, pdf)).toBeNull();
    expect(uploadProblem({ name: 'x.pdf', size: MANAGE_MAX_FILE_BYTES + 1 }, pdf)).toBe('tooLarge');
    expect(uploadProblem({ name: 'x.pdf', size: 0 }, pdf)).toBe('empty');
    expect(uploadProblem({ name: 'x..pdf/../', size: 5 }, pdf)).toBe('name');
  });

  it('checks the name before the type, so a bad name is reported first', () => {
    expect(uploadProblem({ name: '.exe', size: 5 }, ['mp3'])).toBe('name');
  });
});

describe('manage page: retries and sign-in', () => {
  it('retries no answer, timeouts, rate limits and server errors only', () => {
    expect(isRetryableStatus(null)).toBe(true);
    expect(isRetryableStatus(408)).toBe(true);
    expect(isRetryableStatus(429)).toBe(true);
    expect(isRetryableStatus(500)).toBe(true);
    expect(isRetryableStatus(503)).toBe(true);
    expect(isRetryableStatus(400)).toBe(false);
    expect(isRetryableStatus(409)).toBe(false);
    expect(isRetryableStatus(404)).toBe(false);
  });

  it('sends the person back to sign-in only on a 401', () => {
    expect(needsSignIn(401)).toBe(true);
    expect(needsSignIn(403)).toBe(false);
    expect(needsSignIn(503)).toBe(false);
  });

  it('shows the API message as sent, or the fallback when there is none', () => {
    expect(messageFrom({ ok: false, error: 'tooMany', message: MANAGE_TEXT.tooMany }, 'x')).toBe(MANAGE_TEXT.tooMany);
    expect(messageFrom(null, 'fallback')).toBe('fallback');
    expect(messageFrom({ message: '   ' }, 'fallback')).toBe('fallback');
    expect(messageFrom({ message: 42 }, 'fallback')).toBe('fallback');
  });

  it('checks an email and a six-digit code roughly, leaving the final check to the API', () => {
    expect(looksLikeEmail('elisa@example.com')).toBe(true);
    expect(looksLikeEmail(' elisa@example.com ')).toBe(true);
    expect(looksLikeEmail('elisa@example')).toBe(false);
    expect(looksLikeEmail('two words@example.com')).toBe(false);
    expect(isSixDigitCode('123456')).toBe(true);
    expect(isSixDigitCode('123 456')).toBe(true);
    expect(isSixDigitCode('12345')).toBe(false);
    expect(isSixDigitCode('12a456')).toBe(false);
  });
});

describe('manage page: dates and money in Australia', () => {
  it('formats dates in Australia/Melbourne time (daylight saving included)', () => {
    // 27 Nov 2026 is in daylight saving (UTC+11): 00:15 UTC is 11:15 in Melbourne.
    expect(formatMelbourne('2026-11-27T00:15:00Z')).toMatch(/27 Nov 2026, 11:15\s?am/);
    // 1 July 2026 is standard time (UTC+10): 14:00 UTC is 00:00 the next day in Melbourne.
    expect(formatMelbourne('2026-06-30T14:00:00Z')).toMatch(/1 Jul(y)? 2026, 12:00\s?am/);
  });

  it('returns an empty string for a missing or invalid date', () => {
    expect(formatMelbourne(null)).toBe('');
    expect(formatMelbourne('not a date')).toBe('');
  });

  it('formats cents as money in Australian dollars', () => {
    expect(formatMoney(28500, 'aud')).toBe('$285.00');
    expect(formatMoney(28500, 'AUD')).toBe('$285.00');
    expect(formatMoney('x', 'aud')).toBe('');
    expect(formatMoney(100, undefined)).toBe('$1.00');
  });
});

describe('manage page: links, queries and labels', () => {
  it('shows only http and https links as links', () => {
    expect(isSafeHttpUrl('https://dashboard.stripe.com/test/payments/pi_1')).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl(null)).toBe(false);
    expect(isSafeHttpUrl('not a url')).toBe(false);
  });

  it('builds the orders query from the filters that are set', () => {
    expect(ordersQuery({})).toBe('');
    expect(ordersQuery({ status: 'paid', q: '  school  ', cursor: 'abc', limit: 25 })).toBe('?status=paid&q=school&cursor=abc&limit=25');
    expect(ordersQuery({ status: '', q: '   ', cursor: null })).toBe('');
  });

  it('maps audit actions and fulfilment steps to copy keys, with a fallback', () => {
    expect(changeKey('upload')).toBe('upload');
    expect(changeKey('sign-in-code-sent')).toBe('signInCodeSent');
    expect(changeKey('something-new')).toBe('other');
    expect(stepKey('buyer-email')).toBe('buyerEmail');
    expect(stepKey('perusal-credit')).toBe('perusalCredit');
    expect(stepKey('mystery')).toBe('other');
  });

  it('turns an audit entry into what, who and when', () => {
    const line = auditLine({ at: '2026-11-27T00:15:00Z', email: 'elisa@example.com', action: 'delete' }, manage.changes);
    expect(line.what).toBe(manage.changes.delete);
    expect(line.who).toBe('elisa@example.com');
    expect(line.when).toMatch(/27 Nov 2026/);
    expect(auditLine({ action: 'odd' }, manage.changes).what).toBe(manage.changes.other);
  });
});

describe('manage page: copy and API messages', () => {
  it('every audit action the API writes has a human label in manage.json', () => {
    const actions = ['sign-in-code-sent', 'sign-in-code-failed', 'sign-in-refused', 'sign-in', 'sign-in-failed', 'sign-out',
      'session-refused', 'upload-start', 'upload', 'replace', 'upload-abort', 'delete', 'download', 'order-resend'];
    for (const a of actions) {
      expect(manage.changes[changeKey(a) as keyof typeof manage.changes], a).toBeTruthy();
      expect(changeKey(a), a).not.toBe('other');
    }
  });

  it('every fulfilment step the webhook records has a label', () => {
    for (const s of ['licence-pdf', 'download-links', 'buyer-email', 'owner-email', 'perusal-credit']) {
      expect(manage.orders.steps[stepKey(s) as keyof typeof manage.orders.steps], s).toBeTruthy();
    }
  });

  it('the API message texts the page shows are the ones the API defines', () => {
    // The page shows the API's own `message`; the client-side refusals copy the API's limits, so they stay in step.
    expect(MANAGE_TEXT.codeSent).toMatch(/six-digit code/);
    expect(FILES_TEXT.tooLarge).toContain('500 MB');
    expect(ORDERS_TEXT.notPaid).toContain('paid order');
    expect(manage.refused.tooLarge).toContain('500 MB');
  });
});

describe('A-29: Home groups', () => {
  const keys = ['edit', 'files', 'orders', 'reports', 'changes', 'report', 'payments', 'mailing', 'help'];
  const all = keys.map((key) => ({ key }));
  it('puts every tile in one of four groups, in the agreed order', () => {
    const g = groupTiles(all);
    expect(g.map((x) => x.heading)).toEqual(['Your website', 'Orders and payments', 'Support', 'Email']);
    expect(g.map((x) => x.tiles.map((t) => t.key))).toEqual([
      ['edit', 'files'], ['orders', 'payments'], ['report', 'reports', 'changes', 'help'], ['mailing'],
    ]);
    expect(g.flatMap((x) => x.tiles).length).toBe(keys.length);
  });
  it('leaves Help out without a help link, and drops a group whose tiles are all hidden', () => {
    const g = groupTiles(all.filter((t) => t.key !== 'help' && t.key !== 'mailing'));
    expect(g.map((x) => x.heading)).toEqual(['Your website', 'Orders and payments', 'Support']);
    expect(g[2]!.tiles.map((t) => t.key)).toEqual(['report', 'reports', 'changes']);
    expect(groupTiles(all.filter((t) => !['orders', 'payments'].includes(t.key))).map((x) => x.key)).toEqual(['website', 'support', 'email']);
    expect(groupTiles([])).toEqual([]);
  });
  it('lists every menu view once', () => {
    expect(MANAGE_GROUPS.flatMap((g) => g.tabs)).toEqual(['files', 'orders', 'assistant', 'reports', 'changes']);
  });
});
