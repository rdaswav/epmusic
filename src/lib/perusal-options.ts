// Buy page (C-14): the musicals a perusal product can be bought for, read from the product document
// (its `perusalScripts` mapping). The server checks the choice again against the catalogue.

/** Wording used when settings.ui.perusalMusicalLabel is empty. New wording, needs client approval (DECISIONS.md [C-14]). */
export const PERUSAL_MUSICAL_LABEL_DEFAULT = 'Choose a musical';

export interface PerusalOption { slug: string; title: string }

interface MappedScript {
  musical?: { title?: string | null; _sys?: { filename?: string | null } | null } | null;
  file?: string | null;
}

/** One option per mapped musical that has a file name, in the editor's order, without repeats. */
export function perusalOptions(product: { kind?: string | null; perusalScripts?: readonly (MappedScript | null)[] | null }): PerusalOption[] {
  if (product.kind !== 'perusal') return [];
  const seen = new Set<string>();
  const out: PerusalOption[] = [];
  for (const e of product.perusalScripts ?? []) {
    const slug = e?.musical?._sys?.filename;
    const title = e?.musical?.title;
    if (!slug || !title || !e?.file?.trim() || seen.has(slug)) continue;
    seen.add(slug);
    out.push({ slug, title });
  }
  return out;
}

/** Wording used when settings.ui.buyPerusalLabel is empty. New wording, needs client approval (DECISIONS.md [C-18]). */
export const BUY_PERUSAL_LABEL_DEFAULT = 'Buy perusal script';

/** The option for one musical (its content slug), or undefined when that musical has no mapped perusal PDF. */
export function perusalFor(
  product: { kind?: string | null; available?: boolean | null; perusalScripts?: readonly (MappedScript | null)[] | null } | null | undefined,
  slug: string | null | undefined,
): PerusalOption | undefined {
  if (!product || !slug || product.available === false) return undefined;
  return perusalOptions(product).find((o) => o.slug === slug);
}

/** The text of a Tina rich-text node, children joined (a paragraph's own words, links and marks included). */
function nodeText(node: unknown): string {
  const n = node as { text?: string; children?: unknown[] } | null | undefined;
  if (!n) return '';
  if (typeof n.text === 'string') return n.text;
  return (n.children ?? []).map(nodeText).join('');
}

/**
 * The one sentence of the perusal product's own description that explains the cost credit (the sentence that says the
 * cost "will be subtracted"). Read from the content word for word, never retyped here. Empty when the editor has
 * since removed or reworded it away.
 */
export function perusalExplanation(body: unknown): string {
  const root = body as { children?: unknown[] } | string | null | undefined;
  const text = typeof root === 'string' ? root : (root?.children ?? []).map(nodeText).join(' ');
  // The text is not normalised: the content has a non-breaking space inside this sentence and it is kept as written.
  const sentences = text.trim().match(/[^.!?]+[.!?]+(?=\s|$)|[^.!?]+$/g) ?? [];
  return sentences.map((s) => s.trim()).find((s) => /\bsubtracted\b/i.test(s)) ?? '';
}
