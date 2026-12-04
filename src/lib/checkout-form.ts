// C-17: the questions asked on our own buy page before the Stripe step (and on the invoice request form).
// Pure module (no imports from other local files except types): wording defaults, the list of "how did you
// hear about us" options, validation, and how the answers travel in Stripe metadata and on the order.
//
// All wording below is NEW COPY needing the client's approval (DECISIONS.md [C-17]). The client can change each
// line in Site settings > Checkout questions (optional `checkoutForm` object, copied into the catalogue by
// scripts/build-catalogue.mjs); the defaults here apply to any field left empty.
import type { ProductKind } from './catalogue';

export const HOW_HEARD_KEYS = ['google', 'social', 'school', 'email', 'other'] as const;
export type HowHeardKey = (typeof HOW_HEARD_KEYS)[number];

// Issue #34: the school's state or territory (stored as the key; "vic" decides who is offered the Victoria workshops).
export const STATE_KEYS = ['vic', 'nsw', 'qld', 'sa', 'wa', 'tas', 'act', 'nt', 'outside'] as const;
export type StateKey = (typeof STATE_KEYS)[number];
export const isState = (v: unknown): v is StateKey => typeof v === 'string' && (STATE_KEYS as readonly string[]).includes(v);

export const CHECKOUT_FORM_TEXT = {
  schoolLabel: 'School or organisation name',
  contactLabel: 'Contact person',
  emailLabel: 'Email address for the contact person',
  emailHelp: 'Your licence and download links are sent to this address.',
  stateLabel: 'State or territory',
  stateVic: 'Victoria',
  stateNsw: 'New South Wales',
  stateQld: 'Queensland',
  stateSa: 'South Australia',
  stateWa: 'Western Australia',
  stateTas: 'Tasmania',
  stateAct: 'Australian Capital Territory',
  stateNt: 'Northern Territory',
  stateOutside: 'Outside Australia',
  errState: 'Please choose the state or territory.',
  howHeardLabel: 'How did you hear about us?',
  howHeardGoogle: 'Google search',
  howHeardSocial: 'Facebook or Instagram',
  howHeardSchool: 'Another school or teacher',
  howHeardEmail: 'An email from EPmusic',
  howHeardOther: 'Other',
  howHeardOtherLabel: 'Please tell us how you heard about us',
  datesLabel: 'Date or dates of the performances',
  datesHelp: 'If known',
  venueLabel: 'Venue of the performances',
  venueHelp: 'If known',
  errSchool: 'Please enter the school or organisation name.',
  errContact: 'Please enter the name of the contact person.',
  errEmail: 'Please enter an email address.',
  errEmailInvalid: 'Please enter a valid email address.',
  errHowHeard: 'Please choose how you heard about us.',
  errHowHeardOther: 'Please tell us how you heard about us.',
  errTooLong: 'Please use {max} characters or fewer.',
  errPlainText: 'Please use letters, numbers and punctuation only.',
  errGeneral: 'Sorry, we could not start checkout. Please check the form and try again.',
} as const;
export type CheckoutFormTextKey = keyof typeof CHECKOUT_FORM_TEXT;
export type CheckoutFormText = Record<CheckoutFormTextKey, string>;
export type CheckoutFormSettings = Partial<Record<string, string | null | undefined>> | null | undefined;

/** The defaults with any non-empty editor override applied (settings.checkoutForm). */
export function formText(s?: CheckoutFormSettings): CheckoutFormText {
  const out = { ...CHECKOUT_FORM_TEXT } as CheckoutFormText;
  for (const k of Object.keys(CHECKOUT_FORM_TEXT) as CheckoutFormTextKey[]) {
    const v = s?.[k];
    if (typeof v === 'string' && v.trim()) out[k] = v.trim();
  }
  return out;
}

/** Option label for a how-heard key (the key is what is stored; the label is the editor's wording). */
export function howHeardOptionLabel(key: HowHeardKey, t: CheckoutFormText): string {
  const map: Record<HowHeardKey, string> = {
    google: t.howHeardGoogle, social: t.howHeardSocial, school: t.howHeardSchool, email: t.howHeardEmail, other: t.howHeardOther,
  };
  return map[key];
}

/** Option label for a state key. */
export function stateOptionLabel(key: StateKey, t: CheckoutFormText): string {
  const map: Record<StateKey, string> = {
    vic: t.stateVic, nsw: t.stateNsw, qld: t.stateQld, sa: t.stateSa, wa: t.stateWa, tas: t.stateTas, act: t.stateAct, nt: t.stateNt, outside: t.stateOutside,
  };
  return map[key];
}
export const stateOptions = (t: CheckoutFormText): { key: StateKey; label: string }[] =>
  STATE_KEYS.map((key) => ({ key, label: stateOptionLabel(key, t) }));

/** The options in the order shown. */
export const howHeardOptions = (t: CheckoutFormText): { key: HowHeardKey; label: string }[] =>
  HOW_HEARD_KEYS.map((key) => ({ key, label: howHeardOptionLabel(key, t) }));

/** One line for emails and the manage page: the option, with what they typed for "Other". Null when unknown. */
export function howHeardText(key: string | null | undefined, other: string | null | undefined, t: CheckoutFormText): string | null {
  if (!isHowHeard(key)) return null;
  const label = howHeardOptionLabel(key, t);
  return key === 'other' && other?.trim() ? `${label}: ${other.trim()}` : label;
}

export const isHowHeard = (v: unknown): v is HowHeardKey => typeof v === 'string' && (HOW_HEARD_KEYS as readonly string[]).includes(v);

/** Longest accepted value per field (characters, after trimming). */
export const FORM_LIMITS = {
  school: 120,
  contactName: 120,
  email: 254,
  howHeardOther: 120,
  performanceDates: 200,
  performanceVenue: 200,
} as const;

// Same pattern as the invoice request form (src/lib/invoice-request.ts re-exports this one).
export const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]+$/;
// C0 and C1 controls (including tab, CR and LF: every field is a single line) and the bidi override characters.
// eslint-disable-next-line no-control-regex
const BAD_CHARS = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/;

export interface CheckoutAnswers {
  school: string;
  contactName: string;
  /** Lower-cased; this is where the licence and the download links go. */
  email: string;
  howHeard: HowHeardKey;
  state: StateKey;
  /** Only when howHeard is "other". */
  howHeardOther: string | null;
  /** Packages and licences only. */
  performanceDates: string | null;
  performanceVenue: string | null;
}

/** Packages and licences are for performances: only they ask for dates and a venue. */
export const asksDatesAndVenue = (kind: ProductKind): boolean => kind === 'package' || kind === 'licence';

export type FieldErrors = Partial<Record<string, string>>;

const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));

function readText(raw: Record<string, unknown>, key: string): { value: string; bad: boolean } {
  const v = raw[key];
  if (typeof v !== 'string') return { value: '', bad: false };
  if (BAD_CHARS.test(v)) return { value: '', bad: true };
  return { value: v.trim(), bad: false };
}

/**
 * Validates the form answers for a product of this kind. Never throws: returns every field's message at once.
 * Values are trimmed; control characters are refused (not stripped); optional answers that do not apply to the
 * product kind are dropped without error.
 */
export function validateAnswers(
  raw: Record<string, unknown>, kind: ProductKind, t: CheckoutFormText,
): { answers: CheckoutAnswers | null; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const tooLong = (n: number) => fill(t.errTooLong, { max: n });

  const text = (key: keyof typeof FORM_LIMITS, requiredMsg: string | null): string => {
    const { value, bad } = readText(raw, key);
    if (bad) { errors[key] = t.errPlainText; return ''; }
    if (!value) { if (requiredMsg) errors[key] = requiredMsg; return ''; }
    if ([...value].length > FORM_LIMITS[key]) { errors[key] = tooLong(FORM_LIMITS[key]); return ''; }
    return value;
  };

  const school = text('school', t.errSchool);
  const contactName = text('contactName', t.errContact);
  const email = text('email', t.errEmail).toLowerCase();
  if (email && !EMAIL_RE.test(email)) errors.email = t.errEmailInvalid;

  const st = readText(raw, 'state');
  let state: StateKey | null = null;
  if (st.bad || !isState(st.value)) errors.state = st.bad ? t.errPlainText : t.errState;
  else state = st.value;

  const hh = readText(raw, 'howHeard');
  let howHeard: HowHeardKey | null = null;
  if (hh.bad || !hh.value) errors.howHeard = hh.bad ? t.errPlainText : t.errHowHeard;
  else if (!isHowHeard(hh.value)) errors.howHeard = t.errHowHeard;
  else howHeard = hh.value;

  let howHeardOther: string | null = null;
  // The free text is only read for "Other": for any other option it is dropped.
  if (howHeard === 'other') {
    const o = text('howHeardOther', t.errHowHeardOther);
    howHeardOther = o || null;
  }

  let performanceDates: string | null = null;
  let performanceVenue: string | null = null;
  if (asksDatesAndVenue(kind)) {
    performanceDates = text('performanceDates', null) || null;
    performanceVenue = text('performanceVenue', null) || null;
  }

  if (Object.keys(errors).length || !howHeard || !state) return { answers: null, errors };
  return { answers: { school, contactName, email, howHeard, state, howHeardOther, performanceDates, performanceVenue }, errors };
}

/** Dates and venue as one text, for readers that only know `orders.performance_details`. Null when neither was given. */
export function combinedDetails(a: { performanceDates?: string | null; performanceVenue?: string | null }): string | null {
  const parts: string[] = [];
  if (a.performanceDates?.trim()) parts.push(`Dates: ${a.performanceDates.trim()}`);
  if (a.performanceVenue?.trim()) parts.push(`Venue: ${a.performanceVenue.trim()}`);
  return parts.length ? parts.join('. ') : null;
}

// ------------------------------------------------------------ Stripe metadata

/** Stripe: at most 50 keys per object, key names up to 40 characters, values up to 500 characters. */
export const STRIPE_METADATA = { maxKeys: 50, maxKeyLength: 40, maxValueLength: 500 } as const;

/**
 * Trims every value to Stripe's 500-character limit (by characters, not UTF-16 units) and refuses an object with
 * more than 50 keys or a key over 40 characters. Each answer has its own key and none can exceed 200 characters
 * once validated, so in practice nothing is cut; the trim only guards a future longer field.
 */
export function fitMetadata(md: Record<string, string>): Record<string, string> {
  const keys = Object.keys(md);
  if (keys.length > STRIPE_METADATA.maxKeys) throw new Error(`metadata has ${keys.length} keys; Stripe allows ${STRIPE_METADATA.maxKeys}`);
  const out: Record<string, string> = {};
  for (const k of keys) {
    if (k.length > STRIPE_METADATA.maxKeyLength) throw new Error(`metadata key ${k} is longer than ${STRIPE_METADATA.maxKeyLength} characters`);
    const chars = [...md[k]];
    out[k] = chars.length > STRIPE_METADATA.maxValueLength ? chars.slice(0, STRIPE_METADATA.maxValueLength).join('') : md[k];
  }
  return out;
}

/** The answers as Stripe session metadata: one key per answer, only keys that have a value. */
export function answersMetadata(a: CheckoutAnswers): Record<string, string> {
  const md: Record<string, string> = {
    school: a.school, contactName: a.contactName, howHeard: a.howHeard, state: a.state,
  };
  if (a.howHeardOther) md.howHeardOther = a.howHeardOther;
  if (a.performanceDates) md.performanceDates = a.performanceDates;
  if (a.performanceVenue) md.performanceVenue = a.performanceVenue;
  return md;
}

export interface StoredAnswers {
  school: string | null;
  contactName: string | null;
  howHeard: HowHeardKey | null;
  /** Null for an order made before the question existed. */
  state: StateKey | null;
  howHeardOther: string | null;
  performanceDates: string | null;
  performanceVenue: string | null;
}

/**
 * Reads the answers back from session metadata (the webhook). Metadata was written by /api/checkout after
 * validation, but a value that does not fit (unknown option, over the limit) is dropped rather than trusted.
 */
export function answersFromMetadata(md: Record<string, string | undefined> | null | undefined): StoredAnswers {
  const get = (k: keyof typeof FORM_LIMITS): string | null => {
    const v = md?.[k];
    if (typeof v !== 'string') return null;
    const t = v.trim();
    return t && [...t].length <= FORM_LIMITS[k] && !BAD_CHARS.test(t) ? t : null;
  };
  const hh = md?.howHeard;
  const howHeard = isHowHeard(hh) ? hh : null;
  const stt = md?.state;
  return {
    school: get('school'),
    contactName: get('contactName'),
    howHeard,
    state: isState(stt) ? stt : null,
    howHeardOther: howHeard === 'other' ? get('howHeardOther') : null,
    performanceDates: get('performanceDates'),
    performanceVenue: get('performanceVenue'),
  };
}
