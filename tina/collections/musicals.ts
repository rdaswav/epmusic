import type { Collection } from 'tinacms';
import { text, longText, textList, seo, image } from './shared';

// File name = the show's URL today (e.g. itsajungleoutthere.md -> /itsajungleoutthere).
export const musicals: Collection = {
  name: 'musicals',
  label: 'Musicals',
  path: 'content/musicals',
  format: 'md',
  ui: { router: ({ document }) => `/${document._sys.filename}` },
  fields: [
    text('title', 'Title', { isTitle: true, required: true }),
    { type: 'number', name: 'order', label: 'Order on lists' },
    longText('tagline', 'One-line hook on cards'),
    ...image('poster', 'Poster'),
    text('cardAges', 'Age line on the musicals list (e.g. "Ages 8-12 (lead cast)")'),
    text('buyLabel', 'Button label for the musical package (e.g. "Buy musical")'),
    text('synopsisHeading', 'Heading above the synopsis'),
    {
      type: 'object', name: 'facts', label: 'Facts',
      fields: [
        text('ages', 'Ages'), text('duration', 'Duration'), text('featuredRoles', 'Featured roles'),
        text('ensembleSize', 'Ensemble size'), text('songs', 'Songs'), longText('cost', 'Cost line'),
      ],
    },
    {
      type: 'object', name: 'compare', label: 'Values for sorting and filtering',
      description: 'Numbers behind the facts above, used to filter and compare shows.',
      fields: [
        { type: 'number', name: 'roles', label: 'Featured roles (number)' },
        { type: 'number', name: 'minutes', label: 'Running time (minutes)' },
        { type: 'string', name: 'season', label: 'Season', options: [{ value: 'any', label: 'Any time of year' }, { value: 'christmas', label: 'Christmas' }] },
      ],
    },
    { type: 'reference', name: 'package', label: 'Package product (sets the price)', collections: ['products'] },
    text('scriptSamplesHeading', 'Heading above the script samples'),
    {
      type: 'object', name: 'scriptSamples', label: 'Script samples', list: true,
      ui: { itemProps: (item) => ({ label: item?.label }) },
      fields: [text('label', 'Link text'), text('file', 'PDF link')],
    },
    text('songsHeading', 'Heading above the song list'),
    textList('songList', 'Musical numbers'),
    text('musicSamplesHeading', 'Heading above the song samples'),
    {
      type: 'object', name: 'musicSamples', label: 'Song samples', list: true,
      ui: { itemProps: (item) => ({ label: item?.title }) },
      fields: [text('title', 'Song'), text('file', 'Audio file')],
    },
    {
      type: 'object', name: 'included', label: 'What the package includes',
      fields: [
        text('heading', 'Heading'), text('intro', 'Intro line'),
        {
          type: 'object', name: 'items', label: 'Items', list: true,
          ui: { itemProps: (item) => ({ label: item?.text }) },
          fields: [longText('text', 'Item'), longText('detail', 'Detail under it'), text('link', 'Link (e.g. licence PDF)')],
        },
        longText('physicalScript', 'Ring-bound script note'),
      ],
    },
    {
      type: 'object', name: 'choreography', label: 'Choreography videos',
      fields: [
        text('heading', 'Heading'), longText('body', 'Text'),
        textList('numbers', 'Numbers covered'),
        longText('priceNote', 'Price and workshop note'),
        text('youtubeId', 'Preview video (YouTube ID)'),
        { type: 'reference', name: 'product', label: 'Product', collections: ['products'] },
        text('buyLabel', 'Button label for the video product (e.g. "Buy video")'),
        text('pillLabel', 'Word in the pill under the buy box (e.g. "Choreography")'),
        text('cardLabel', 'Text beside the pill, start (e.g. "Optional extra: Choreography Videos."); the price follows from the product'),
        text('cardNote', 'Text beside the pill, words after the price (optional)'),
      ],
    },
    {
      type: 'object', name: 'reviews', label: 'Audience and staff reviews', list: true,
      ui: { itemProps: (item) => ({ label: item?.quote?.slice(0, 60) }) },
      fields: [longText('quote', 'Quote'), text('attribution', 'Who said it')],
    },
    text('reviewsHeading', 'Heading above the reviews'),
    text('studentReviewsHeading', 'Heading above the student reviews'),
    {
      type: 'object', name: 'studentReviews', label: 'Student reviews', list: true,
      ui: { itemProps: (item) => ({ label: item?.quote?.slice(0, 60) }) },
      fields: [longText('quote', 'Quote')],
    },
    {
      type: 'object', name: 'trailer', label: 'Trailer',
      fields: [text('heading', 'Heading'), longText('intro', 'Text above the video'), text('youtubeId', 'YouTube video ID')],
    },
    longText('closingCaption', 'Caption at the end of the page'),
    ...image('heroImage', 'Production photo'),
    seo,
    { type: 'rich-text', name: 'body', label: 'Synopsis', isBody: true },
    // A-23: optional photo shown under the synopsis (The Christmas Story).
    ...image('photo', 'Photo under the synopsis'),
    longText('photoCaption', 'Caption under the synopsis photo'),
    // A-23: optional list of team members shown as the founder cards (in order). Empty = Elisa alone.
    {
      type: 'object', name: 'writers', label: 'Writers shown on the page (in order; empty = the founder only)', list: true,
      ui: { itemProps: (item: { member?: { _sys?: { filename?: string } } }) => ({ label: item?.member?._sys?.filename }) },
      fields: [{ type: 'reference', name: 'member', label: 'Team member', collections: ['team'] }],
    },
  ],
};
