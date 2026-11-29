import type { Collection } from 'tinacms';
import { text, longText, textList, image } from './shared';

export const team: Collection = {
  name: 'team',
  label: 'Our team',
  path: 'content/team',
  format: 'md',
  ui: { router: () => '/ourteam' },
  fields: [
    text('name', 'Name', { isTitle: true, required: true }),
    text('fullName', 'Full name (credits)'),
    text('role', 'Role'),
    text('workshopRole', 'Workshops they run'),
    { type: 'boolean', name: 'founder', label: 'Show as the writer on the home and show pages' },
    { type: 'number', name: 'order', label: 'Order' },
    ...image('photo', 'Photo'),
    text('photoPosition', 'Photo in the circle: focal point, e.g. "50% 30%" (optional; blank = top of the photo)'),
    { type: 'number', name: 'photoZoom', label: 'Photo in the circle: zoom from 1 to 3, about the focal point (optional; blank = whole photo)' },
    longText('shortBio', 'Short bio (home and show pages)'),
    { type: 'rich-text', name: 'body', label: 'Full bio', isBody: true },
  ],
};

export const reviews: Collection = {
  name: 'reviews',
  label: 'Reviews',
  path: 'content/reviews',
  format: 'json',
  ui: { router: () => '/reviews' },
  fields: [
    longText('quote', 'Quote', { required: true, isTitle: true }),
    text('musical', 'Show named after the quote, e.g. (When I Grow Up)'),
    textList('attribution', 'Attribution lines'),
    { type: 'number', name: 'order', label: 'Order' },
    { type: 'boolean', name: 'featured', label: 'Show on the home page' },
  ],
};

export const clients: Collection = {
  name: 'clients',
  label: 'Schools we have worked with',
  path: 'content/clients',
  format: 'json',
  ui: { router: () => '/ourclients', allowedActions: { create: false, delete: false } },
  fields: [
    text('heading', 'Heading'), longText('intro', 'Intro'),
    ...image('photo', 'Photo'), text('photoCaption', 'Photo caption'),
    text('listHeading', 'List heading'),
    textList('schools', 'Schools'),
    { type: 'object', name: 'seo', label: 'Search engines', fields: [text('title', 'Page title'), longText('description', 'Description')] },
  ],
};

export const posts: Collection = {
  name: 'posts',
  label: 'Blog posts',
  path: 'content/posts',
  format: 'md',
  ui: { router: ({ document }) => `/post/${document._sys.filename}` },
  fields: [
    text('title', 'Title', { isTitle: true, required: true }),
    { type: 'datetime', name: 'date', label: 'Published' },
    {
      type: 'object', name: 'downloads', label: 'Download buttons', list: true,
      ui: { itemProps: (item) => ({ label: item?.label }) },
      fields: [text('label', 'Button text'), text('file', 'File (e.g. /uploads/files/...)')],
    },
    { type: 'datetime', name: 'updated', label: 'Updated' },
    ...image('heroImage', 'Main image'),
    longText('heroCaption', 'Caption under the main image'),
    { type: 'object', name: 'seo', label: 'Search engines', fields: [text('title', 'Page title'), longText('description', 'Description')] },
    { type: 'rich-text', name: 'body', label: 'Post', isBody: true },
  ],
};
