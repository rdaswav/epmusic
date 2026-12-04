// C-17: validation, wording and the metadata round trip of the checkout questions (pure module, no DB).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  answersFromMetadata, answersMetadata, asksDatesAndVenue, CHECKOUT_FORM_TEXT, combinedDetails, EMAIL_RE, fitMetadata, formText,
  FORM_LIMITS, HOW_HEARD_KEYS, STATE_KEYS, howHeardOptions, howHeardText, STRIPE_METADATA, validateAnswers, type CheckoutAnswers,
} from '../../src/lib/checkout-form';

const T = formText();
const good = {
  school: ' St Test Primary ', contactName: 'Pat Smith', email: ' Pat@School.EXAMPLE ', state: 'vic', howHeard: 'google',
  performanceDates: '3 June', performanceVenue: 'Hall',
};
const v = (raw: Record<string, unknown>, kind: Parameters<typeof validateAnswers>[1] = 'package') => validateAnswers(raw, kind, T);

describe('validateAnswers', () => {
  it('trims, lower-cases the email and returns every answer', () => {
    expect(v(good)).toEqual({
      errors: {},
      answers: {
        school: 'St Test Primary', contactName: 'Pat Smith', email: 'pat@school.example', state: 'vic', howHeard: 'google',
        howHeardOther: null, performanceDates: '3 June', performanceVenue: 'Hall',
      },
    });
  });

  it('every required field has its own message; dates and venue are optional', () => {
    const r = v({});
    expect(r.answers).toBeNull();
    expect(r.errors).toEqual({
      school: T.errSchool, contactName: T.errContact, email: T.errEmail, state: T.errState, howHeard: T.errHowHeard,
    });
    for (const k of ['performanceDates', 'performanceVenue']) expect(r.errors).not.toHaveProperty(k);
    const ok = v({ ...good, performanceDates: undefined, performanceVenue: '  ' });
    expect(ok.answers).toMatchObject({ performanceDates: null, performanceVenue: null });
  });

  it('state must be one of the nine keys, and is required', () => {
    for (const key of STATE_KEYS) expect(v({ ...good, state: key }).answers?.state).toBe(key);
    for (const bad of ['', ' ', 'VIC', 'victoria', 'constructor', '__proto__', ['vic'], 7]) expect(v({ ...good, state: bad }).errors.state).toBe(T.errState);
    expect(STATE_KEYS).toContain('outside');
  });

  it('whitespace-only counts as missing', () => {
    const r = v({ ...good, school: '   ', contactName: ' ', email: ' ' });
    expect(Object.keys(r.errors)).toEqual(['school', 'contactName', 'email']);
  });

  it.each(['plain', 'a@b', 'a@@b.c', 'a b@c.d', '<a>@b.c', 'a@b.c,d@e.f', 'a@b.c;d@e.f', '"a"@b.c', 'a@(b).c'])('email %j is not valid', (email) => {
    expect(v({ ...good, email }).errors.email).toBe(T.errEmailInvalid);
  });

  it('accepts ordinary addresses, uses the shared pattern and caps the length at 254', () => {
    for (const email of ['a@b.co', 'first.last+tag@school.vic.edu.au']) expect(v({ ...good, email }).errors.email).toBeUndefined();
    expect(EMAIL_RE.test('x@y.z')).toBe(true);
    const long = `${'a'.repeat(250)}@b.co`;
    expect(v({ ...good, email: long }).errors.email).toBe(T.errTooLong.replace('{max}', '254'));
  });

  it('howHeard must be one of the five keys', () => {
    for (const key of HOW_HEARD_KEYS) {
      const r = v({ ...good, howHeard: key, howHeardOther: key === 'other' ? 'A friend' : undefined });
      expect(r.errors).toEqual({});
      expect(r.answers?.howHeard).toBe(key);
    }
    for (const bad of ['bing', 'Google', 'GOOGLE', 'goog le', 'constructor', '__proto__', 'toString', ['google'], 3, null, {}]) {
      const r = v({ ...good, howHeard: bad });
      expect(r.answers).toBeNull();
      expect(r.errors.howHeard).toBeTruthy();
    }
  });

  it('"other" needs its text (up to 120); for any other option the text is dropped', () => {
    expect(v({ ...good, howHeard: 'other' }).errors.howHeardOther).toBe(T.errHowHeardOther);
    expect(v({ ...good, howHeard: 'other', howHeardOther: '   ' }).errors.howHeardOther).toBe(T.errHowHeardOther);
    expect(v({ ...good, howHeard: 'other', howHeardOther: 'x'.repeat(120) }).answers?.howHeardOther).toHaveLength(120);
    expect(v({ ...good, howHeard: 'other', howHeardOther: 'x'.repeat(121) }).errors.howHeardOther).toBe(T.errTooLong.replace('{max}', '120'));
    expect(v({ ...good, howHeard: 'school', howHeardOther: 'x'.repeat(500) }).answers).toMatchObject({ howHeard: 'school', howHeardOther: null });
  });

  it('length limits: school and contact 120, dates and venue 200 (characters, not UTF-16 units)', () => {
    expect(FORM_LIMITS).toMatchObject({ school: 120, contactName: 120, howHeardOther: 120, performanceDates: 200, performanceVenue: 200 });
    expect(v({ ...good, school: 'x'.repeat(120) }).errors.school).toBeUndefined();
    expect(v({ ...good, school: 'x'.repeat(121) }).errors.school).toBe(T.errTooLong.replace('{max}', '120'));
    expect(v({ ...good, contactName: 'x'.repeat(121) }).errors.contactName).toBeTruthy();
    expect(v({ ...good, performanceDates: 'x'.repeat(200) }).errors).toEqual({});
    expect(v({ ...good, performanceDates: 'x'.repeat(201) }).errors.performanceDates).toBe(T.errTooLong.replace('{max}', '200'));
    expect(v({ ...good, performanceVenue: 'x'.repeat(201) }).errors.performanceVenue).toBeTruthy();
    // 200 emoji are 400 UTF-16 units but 200 characters: allowed.
    expect(v({ ...good, performanceVenue: '\u{1F3AD}'.repeat(200) }).errors).toEqual({});
  });

  it.each(['a\u0000b', 'a\nb', 'a\rb', 'a\tb', 'a\u007fb', 'a\u0085b', 'a‮b', 'a⁧b'])('control or direction characters (%j) are refused, not stripped', (bad) => {
    for (const field of ['school', 'contactName', 'email', 'howHeardOther', 'performanceDates', 'performanceVenue']) {
      const raw = { ...good, howHeard: 'other', howHeardOther: 'x', [field]: bad };
      const r = v(raw);
      expect(r.errors[field], field).toBeTruthy();
      expect(r.answers).toBeNull();
    }
  });

  it('non-string values are treated as missing, never coerced', () => {
    const r = v({ ...good, school: ['a'], contactName: { a: 1 }, email: 5 });
    expect(Object.keys(r.errors)).toEqual(['school', 'contactName', 'email']);
  });

  it('dates and venue apply to packages and licences only', () => {
    expect(['package', 'licence'].map((k) => asksDatesAndVenue(k as any))).toEqual([true, true]);
    expect(['choreography', 'perusal'].map((k) => asksDatesAndVenue(k as any))).toEqual([false, false]);
    for (const kind of ['choreography', 'perusal'] as const) {
      expect(v(good, kind).answers).toMatchObject({ performanceDates: null, performanceVenue: null });
      // An over-long or bad value in a field that does not apply is not an error: it is ignored.
      expect(v({ ...good, performanceDates: 'x'.repeat(999) }, kind).errors).toEqual({});
    }
  });

  it('all wrong fields are reported together, in page order', () => {
    const r = v({ school: '', contactName: 'x'.repeat(200), email: 'nope', howHeard: 'other', howHeardOther: '' });
    expect(Object.keys(r.errors)).toEqual(['school', 'contactName', 'email', 'state', 'howHeardOther']);
  });
});

describe('wording', () => {
  it('has the five options in the client\'s order', () => {
    expect(howHeardOptions(T).map((o) => o.label)).toEqual([
      'Google search', 'Facebook or Instagram', 'Another school or teacher', 'An email from EPmusic', 'Other',
    ]);
    expect(HOW_HEARD_KEYS).toEqual(['google', 'social', 'school', 'email', 'other']);
  });

  it('editor overrides replace the defaults; empty or blank ones fall back', () => {
    const t = formText({ schoolLabel: '  Your school ', contactLabel: '', emailHelp: '   ', howHeardGoogle: 'Search engine', nonsense: 'x' });
    expect(t.schoolLabel).toBe('Your school');
    expect(t.contactLabel).toBe(CHECKOUT_FORM_TEXT.contactLabel);
    expect(t.emailHelp).toBe(CHECKOUT_FORM_TEXT.emailHelp);
    expect(howHeardOptions(t)[0].label).toBe('Search engine');
    expect(formText(null)).toEqual(CHECKOUT_FORM_TEXT);
  });

  it('howHeardText words an answer for emails and the manage page', () => {
    expect(howHeardText('social', null, T)).toBe('Facebook or Instagram');
    expect(howHeardText('other', ' A friend ', T)).toBe('Other: A friend');
    expect(howHeardText('other', null, T)).toBe('Other');
    expect(howHeardText('bing', null, T)).toBeNull();
    expect(howHeardText(null, null, T)).toBeNull();
  });

  it('the Tina settings object lists exactly the wording keys', () => {
    const src = readFileSync(resolve(__dirname, '../../tina/collections/settings.ts'), 'utf8');
    const block = src.slice(src.indexOf("name: 'checkoutForm'"), src.indexOf("name: 'thankYou'"));
    const names = [...block.matchAll(/text\('(\w+)'/g)].map((m) => m[1]).sort();
    expect(names).toEqual(Object.keys(CHECKOUT_FORM_TEXT).sort());
  });

  it('every default is plain text a person can read: no markup, short, not ending without punctuation for messages', () => {
    for (const [k, s] of Object.entries(CHECKOUT_FORM_TEXT)) {
      expect(s, k).not.toMatch(/[<>]/);
      expect(s.length, k).toBeLessThanOrEqual(80);
      if (k.startsWith('err')) expect(s, k).toMatch(/[.]$/);
    }
  });
});

describe('combinedDetails', () => {
  it('writes dates and venue as one text for older readers, only what was given', () => {
    expect(combinedDetails({ performanceDates: '3 June', performanceVenue: 'Hall' })).toBe('Dates: 3 June. Venue: Hall');
    expect(combinedDetails({ performanceDates: '3 June' })).toBe('Dates: 3 June');
    expect(combinedDetails({ performanceVenue: ' Hall ' })).toBe('Venue: Hall');
    expect(combinedDetails({ performanceDates: ' ', performanceVenue: null })).toBeNull();
    expect(combinedDetails({})).toBeNull();
  });
});

describe('Stripe metadata', () => {
  const answers: CheckoutAnswers = {
    school: 'S'.repeat(120), contactName: 'C'.repeat(120), email: 'a@b.co', state: 'vic', howHeard: 'other', howHeardOther: 'O'.repeat(120),
    performanceDates: 'D'.repeat(200), performanceVenue: 'V'.repeat(200),
  };

  it('round trip: what is written is what is read back', () => {
    const md = answersMetadata(answers);
    expect(md).toEqual({
      school: answers.school, contactName: answers.contactName, howHeard: 'other', state: 'vic', howHeardOther: answers.howHeardOther,
      performanceDates: answers.performanceDates, performanceVenue: answers.performanceVenue,
    });
    expect(answersFromMetadata(md)).toEqual({
      school: answers.school, contactName: answers.contactName, howHeard: 'other', state: 'vic', howHeardOther: answers.howHeardOther,
      performanceDates: answers.performanceDates, performanceVenue: answers.performanceVenue,
    });
  });

  it('only keys with a value are written, and the email is not duplicated into metadata', () => {
    const md = answersMetadata({ ...answers, state: 'vic', howHeard: 'google', howHeardOther: null, performanceDates: null, performanceVenue: null });
    expect(Object.keys(md)).toEqual(['school', 'contactName', 'howHeard', 'state']);
  });

  it('the longest possible answers fit Stripe: at most 50 keys, key names 40 characters, values 500 characters', () => {
    const md = fitMetadata({ sku: 'x', performances: '6', includedPerformances: '2', orderId: 'o', licenceNumber: 'EP-2026-0001', perusalMusical: 'm', ...answersMetadata(answers) });
    expect(Object.keys(md).length).toBeLessThanOrEqual(STRIPE_METADATA.maxKeys);
    for (const [k, val] of Object.entries(md)) {
      expect(k.length).toBeLessThanOrEqual(STRIPE_METADATA.maxKeyLength);
      expect([...val].length).toBeLessThanOrEqual(STRIPE_METADATA.maxValueLength);
    }
    // Nothing was cut: every validated answer is far below 500 characters.
    expect(md.performanceDates).toBe(answers.performanceDates);
  });

  it('fitMetadata trims an over-long value by characters (no split surrogate pair) and refuses too many or too long keys', () => {
    const cut = fitMetadata({ a: '\u{1F3AD}'.repeat(600) });
    expect([...cut.a]).toHaveLength(500);
    expect(cut.a).toBe('\u{1F3AD}'.repeat(500));
    expect(() => fitMetadata(Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`k${i}`, 'v'])))).toThrow(/51 keys/);
    expect(() => fitMetadata({ [`${'k'.repeat(41)}`]: 'v' })).toThrow(/longer than 40/);
    expect(Object.keys(fitMetadata(Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`k${i}`, 'v'])))).length).toBe(50);
  });

  it('answersFromMetadata drops anything that does not fit instead of trusting it', () => {
    const r = answersFromMetadata({
      school: ' ', contactName: 'x'.repeat(121), howHeard: 'bing', howHeardOther: 'text', performanceDates: 'a\u0000b', performanceVenue: ' Hall ',
    });
    expect(r).toEqual({
      school: null, contactName: null, howHeard: null, state: null, howHeardOther: null, performanceDates: null, performanceVenue: 'Hall',
    });
    expect(answersFromMetadata(undefined).howHeard).toBeNull();
    // "other" text is read only for the "other" option.
    expect(answersFromMetadata({ state: 'vic', howHeard: 'google', howHeardOther: 'x' }).howHeardOther).toBeNull();
  });
});
