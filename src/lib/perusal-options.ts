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
