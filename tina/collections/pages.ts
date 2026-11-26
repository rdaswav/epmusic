import type { Collection, Template } from 'tinacms';
import { text, longText, textList, seo, image } from './shared';

// One file per page; file name = URL path segment (home = "/").
const route = (name: string) => (name === 'home' ? '/' : `/${name}`);

const section = {
  type: 'object', name: 'sections', label: 'Sections', list: true,
  ui: { itemProps: (item: { heading?: string }) => ({ label: item?.heading }) },
  fields: [text('heading', 'Heading'), { type: 'rich-text', name: 'body', label: 'Text' }],
} as const;

const home: Template = {
  name: 'home', label: 'Home page',
  fields: [
    seo,
    text('heroHeading', 'Main heading'), longText('heroLead', 'Intro under the heading'),
    text('heroPriceLine', 'Price line in the opening section'),
    ...image('heroImage', 'Opening photo'),
    text('musicalsHeading', 'Heading above the musicals'), longText('musicalsIntro', 'Line under it'),
    text('reviewsHeading', 'Heading above the reviews'),
    text('aboutHeading', 'About heading'), section as never,
    { type: 'object', name: 'gallery', label: 'Production photos', list: true, ui: { itemProps: (i: { caption?: string }) => ({ label: i?.caption }) }, fields: [...image('image', 'Photo'), longText('caption', 'Caption')] },
    longText('signOff', 'Sign-off'),
    text('contactHeading', 'Contact heading'),
  ],
};

const simple: Template = {
  name: 'simple', label: 'Text page',
  fields: [
    seo, text('heading', 'Heading'), { type: 'rich-text', name: 'body', label: 'Text' },
    ...image('image', 'Photo'),
    textList('listItems', 'Bulleted list (shown after the text)'),
    longText('closing', 'Closing text (after the list)'),
    { type: 'boolean', name: 'draft', label: 'Draft: hide from menus and search engines' },
  ],
};

const listing: Template = {
  name: 'listing', label: 'List page (musicals, buy, reviews, team, blog)',
  fields: [seo, text('heading', 'Heading'), longText('intro', 'Intro'), longText('footnote', 'Note at the bottom')],
};

const workshops: Template = {
  name: 'workshops', label: 'Workshops page',
  fields: [
    seo, text('heading', 'Heading'), ...image('heroImage', 'Main photo'), longText('heroCaption', 'Caption'),
    { type: 'rich-text', name: 'body', label: 'Text' },
    { type: 'object', name: 'photos', label: 'Photos', list: true, ui: { itemProps: (i: { caption?: string }) => ({ label: i?.caption }) }, fields: [...image('image', 'Photo'), longText('caption', 'Caption')] },
    text('presentersHeading', 'Presenters heading'),
    longText('closing', 'Closing text'),
  ],
};

const videos: Template = {
  name: 'videos', label: 'Videos page',
  fields: [
    seo, text('heading', 'Heading'),
    { type: 'object', name: 'videos', label: 'Videos', list: true, ui: { itemProps: (i: { title?: string }) => ({ label: i?.title }) }, fields: [text('title', 'Title'), text('youtubeId', 'YouTube video ID')] },
  ],
};

const contact: Template = {
  name: 'contact', label: 'Contact page',
  fields: [seo, text('heading', 'Heading'), text('phoneLabel', 'Phone label'), text('emailLabel', 'Email label'), text('socialLabel', 'Social media label'), text('success', 'Message after sending'),
    {
      type: 'object', name: 'formLabels', label: 'Contact form labels',
      fields: [text('name', 'Name'), text('school', 'School or theatre group'), text('email', 'Email'), text('subject', 'Subject'), text('message', 'Message'), text('submit', 'Send button')],
    },
  ],
};

// A-19: the unlisted /report page (not in menus, the sitemap or search). Wording only; the handler's own texts are in the messages below.
const report: Template = {
  name: 'report', label: 'Report page (unlisted)',
  fields: [
    seo, text('heading', 'Heading'), longText('intro', 'Intro'),
    {
      type: 'object', name: 'labels', label: 'Form labels',
      fields: [
        text('typeQuestion', 'Question above the choices'), text('design', 'Choice: design or layout'), text('wording', 'Choice: wording or text'),
        text('order', 'Choice: an order or download'), text('broken', 'Choice: something is broken'),
        text('page', 'Page address label'), longText('pageHelp', 'Page address help'), text('message', 'Report label'),
        text('name', 'Name label'), text('screenshot', 'Screenshot label'), longText('screenshotHelp', 'Screenshot help'),
        text('submit', 'Send button'),
      ],
    },
    {
      type: 'object', name: 'messages', label: 'Messages (shown after sending or when a field is wrong)',
      fields: [
        longText('verification', 'Verification failed'), longText('verificationDown', 'Verification not available'),
        longText('tooMany', 'Too many reports'), longText('notSent', 'Report not sent'),
        longText('screenshotFailed', 'Screenshot not saved'), longText('unavailable', 'Reports not available'),
        longText('invalid', 'Form not valid'), longText('tooLarge', 'Screenshot too large'), longText('notImage', 'Screenshot not an image'),
      ],
    },
  ],
};

export const pages: Collection = {
  name: 'pages',
  label: 'Pages',
  path: 'content/pages',
  format: 'json',
  ui: { router: ({ document }) => route(document._sys.filename) },
  templates: [home, listing, simple, workshops, videos, contact, report],
};

export { textList };
