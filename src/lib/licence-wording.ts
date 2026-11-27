// Number wording inside the licence conditions (C-15).
//
// The conditions are the client's wording and live in the licence product's `conditions`
// list (editor-owned). Where the template says TWO / TWICE the product stores a token, so
// the licence can say what the buyer actually paid for:
//
//   {PERFORMANCES}  "TWO performances" (one: "ONE performance")
//   {NUMBER}        "TWO"
//   {TIMES}         "TWICE" (one: "ONCE", three: "THREE TIMES")
//
// Pure, no dependencies: used by the PDF renderer and by the buy panel that shows the
// conditions to buyers (which fills the standard included count).

/** The standard licence: a package includes two performances. */
export const DEFAULT_LICENCE_PERFORMANCES = 2;

const WORDS = [
  '', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE', 'TEN', 'ELEVEN', 'TWELVE',
  'THIRTEEN', 'FOURTEEN', 'FIFTEEN', 'SIXTEEN', 'SEVENTEEN', 'EIGHTEEN', 'NINETEEN', 'TWENTY',
] as const;

export interface PerformanceWording {
  /** The count actually used (a whole number, at least 1). */
  count: number;
  /** "TWO" */
  number: string;
  /** "TWO performances" / "ONE performance" */
  performances: string;
  /** "TWICE" / "THREE TIMES" / "ONCE" */
  times: string;
}

/** A usable count: a whole number of at least 1, else the standard two. */
export function normalisePerformances(n: unknown): number {
  return typeof n === 'number' && Number.isFinite(n) && n >= 1 ? Math.floor(n) : DEFAULT_LICENCE_PERFORMANCES;
}

/** Number words for a performance count: 2 gives TWO and TWICE, 3 gives THREE and THREE TIMES. */
export function performanceWording(n: unknown): PerformanceWording {
  const count = normalisePerformances(n);
  const number = count < WORDS.length ? WORDS[count] : String(count);
  return {
    count,
    number,
    performances: count === 1 ? `${number} performance` : `${number} performances`,
    times: count === 1 ? 'ONCE' : count === 2 ? 'TWICE' : `${number} TIMES`,
  };
}

/**
 * Condition text for a licence of `count` performances. Replaces the tokens above. The old
 * placeholder "(INSERT NUMBER)" (from conditions saved before C-15) is replaced too, so it can
 * never reach a buyer. Anything else is left exactly as the editor wrote it.
 */
export function fillLicenceWording(text: string, count: unknown): string {
  const w = performanceWording(count);
  return text
    .replace(/\{PERFORMANCES\}/g, w.performances)
    .replace(/\{TIMES\}/g, w.times)
    .replace(/\{NUMBER\}/g, w.number)
    .replace(/\(INSERT NUMBER\)/g, w.number);
}
