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
    textList('conditions', 'Licence conditions (licence products only)'),
    longText('purchaseNote', 'Note under the buy button'),
    textList('files', 'Download files (storage keys)', { description: developerNote }),
    seo,
    { type: 'rich-text', name: 'body', label: 'Description', isBody: true },
  ],
};
