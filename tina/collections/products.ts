import type { Collection } from 'tinacms';
import { text, longText, textList, seo, developerNote } from './shared';

// One entry per thing a school can buy. The single source of every price.
// File name = the old /product-page/<slug> so existing links keep working.
export const products: Collection = {
  name: 'products',
  label: 'Products and prices',
  path: 'content/products',
  format: 'md',
  ui: { router: ({ document }) => `/product-page/${document._sys.filename}` },
  fields: [
    text('name', 'Product name', { isTitle: true, required: true }),
    { type: 'number', name: 'price', label: 'Price (AUD, including any GST)', required: true },
    {
      type: 'string', name: 'kind', label: 'Type', required: true,
      options: [
        { value: 'package', label: 'Musical package' }, { value: 'choreography', label: 'Choreography videos' },
        { value: 'licence', label: 'Extra performing rights licence' }, { value: 'perusal', label: 'Perusal script' },
      ],
    },
    { type: 'reference', name: 'musical', label: 'Musical', collections: ['musicals'] },
    text('shopLabel', 'Label on the buy page (e.g. "Optional extra!")'),
    { type: 'number', name: 'order', label: 'Order on the buy page' },
    { type: 'image', name: 'image', label: 'Image' },
    text('imageAlt', 'Image description'),
    { type: 'boolean', name: 'available', label: 'Available to buy' },
    { type: 'boolean', name: 'hideFromBuyPage', label: 'Hide from the buy page and its list (the product can still be bought; its page stays for old links but is not indexed)' },
    textList('conditions', 'Licence conditions (licence products only)', {
      description: 'The wording printed on every licence, one condition per row, in order. Where the number of performances belongs, type {PERFORMANCES} (prints TWO performances on a standard licence, THREE performances on a licence for three) or {TIMES} (prints TWICE, THREE TIMES). Leave those two as they are.',
    }),
    longText('purchaseNote', 'Note under the buy button'),
    textList('files', 'Download files (storage keys)', { description: developerNote }),
    text('playlistUrl', 'Choreography videos: YouTube playlist link (choreography products only)', {
      description: 'PAID CONTENT. Sent to the buyer in their order email only; it is never shown on the website. Must look like https://www.youtube.com/playlist?list=... with nothing else after the playlist code. Leave empty for every other product. Edit it from the Products list, not from the page preview.',
    }),
    {
      type: 'object', name: 'perusalScripts', list: true,
      label: 'Perusal scripts: which musicals can be bought (perusal product only)',
      description: 'One row per musical that has a perusal PDF uploaded. Only musicals listed here can be chosen on the buy page. ' + developerNote,
      ui: { itemProps: (item) => ({ label: item?.file }) },
      fields: [
        { type: 'reference', name: 'musical', label: 'Musical', collections: ['musicals'], required: true },
        text('file', 'File name in storage (under products/perusal-scripts-1/)', { required: true }),
      ],
    },
    seo,
    { type: 'rich-text', name: 'body', label: 'Description', isBody: true },
  ],
};
