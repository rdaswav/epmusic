import type { TinaField } from 'tinacms';

// Small field helpers so every collection describes fields the same way.
export const text = (name: string, label: string, extra: Partial<TinaField> = {}): TinaField =>
  ({ type: 'string', name, label, ...extra }) as TinaField;
export const longText = (name: string, label: string, extra: Partial<TinaField> = {}): TinaField =>
  ({ type: 'string', name, label, ui: { component: 'textarea' }, ...extra }) as TinaField;
export const textList = (name: string, label: string, extra: Partial<TinaField> = {}): TinaField =>
  ({ type: 'string', name, label, list: true, ...extra }) as TinaField;

export const seo: TinaField = {
  type: 'object',
  name: 'seo',
  label: 'Search engines',
  description: 'How this page appears in Google results. Not shown on the page.',
  fields: [
    text('title', 'Page title (browser tab and Google)'),
    longText('description', 'Description (Google snippet)'),
  ],
};

export const image = (name: string, label: string): TinaField[] => [
  { type: 'image', name, label } as TinaField,
  text(`${name}Alt`, `${label}: description for screen readers and Google`),
];

// Fields the developer manages; shown to the editor but labelled as such.
export const developerNote = 'Managed by your developer. Please leave unchanged.';
