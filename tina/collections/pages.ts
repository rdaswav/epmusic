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
    text('heroImagePosition', 'Opening photo: focal point, e.g. "50% 20%" (optional; blank = centred)'),
    // A-23: reviews shown under the hero, in order. The excerpt (optional) replaces the full quote on that card.
    {
      type: 'object', name: 'featuredReviews', label: 'Quotes in the opening strip (in order)', list: true,
      description: 'The quotes that scroll in the carousel in the strip under the opening section. Pick reviews from the Reviews list. An excerpt, if filled in, is shown instead of the full quote (use words from the review).',
      ui: { itemProps: (item: { review?: { _sys?: { filename?: string } } }) => ({ label: item?.review?._sys?.filename }) },
      fields: [
        { type: 'reference', name: 'review', label: 'Review', collections: ['reviews'] },
        longText('excerpt', 'Shorter quote (optional)'),
      ],
    },
    // A-27: the note in the opening strip, beside the quotes and the royalty note (optional; blank = no note).
    // Google rating link under the opening title (optional; blank rating = not shown). Check the count now and then.
    text('googleRating', 'Google rating (e.g. 4.9)'), text('googleReviewCount', 'Number of Google reviews'),
    text('googleReviewsUrl', 'Link to the Google reviews'), text('googleRatingLabel', 'Words after the count (e.g. Google reviews)'),
    text('performedNote', 'Note in the opening strip about performances (optional)'),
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
    { type: 'object', name: 'photos', label: 'Photos', list: true, ui: { itemProps: (i: { caption?: string }) => ({ label: i?.caption }) }, fields: [...image('image', 'Photo'), ...image('secondImage', 'Second photo, shown beside the first (optional)'), longText('caption', 'Caption')] },
    text('presentersHeading', 'Presenters heading'),
    longText('closing', 'Closing text'),
  ],
};

const videos: Template = {
  name: 'videos', label: 'Videos page',
  fields: [
    seo, text('heading', 'Heading'),
    { type: 'object', name: 'videos', label: 'Videos', list: true, ui: { itemProps: (i: { title?: string }) => ({ label: i?.title }) }, fields: [text('title', 'Title'), text('youtubeId', 'YouTube video ID'), { type: 'string', name: 'group', label: 'Group (Trailers, Clips, Choreography or Workshops)', options: [{ value: 'trailers', label: 'Trailers' }, { value: 'clips', label: 'Clips' }, { value: 'choreography', label: 'Choreography' }, { value: 'workshops', label: 'Workshops' }] }] },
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

// A-20: the unlisted /manage/ page (sign in, Files, Orders; not in menus, the sitemap or search). Wording only; the
// API's own messages come from the server.
const manage: Template = {
  name: 'manage', label: 'Manage page (unlisted)',
  fields: [
    seo, text('heading', 'Heading'), longText('intro', 'Intro'),
    {
      type: 'object', name: 'signIn', label: 'Sign-in step',
      fields: [
        text('checking', 'Checking sign-in'), text('invalidEmail', 'Email not valid'), text('emailLabel', 'Email box label'), text('sendCode', 'Send a code button'),
        text('codeLabel', 'Code box label'), longText('codeHint', 'Code box hint'), text('signIn', 'Sign in button'),
        text('newCode', 'Send a new code button'), text('changeEmail', 'Use a different email link'),
      ],
    },
    {
      type: 'object', name: 'nav', label: 'Navigation after sign-in',
      fields: [
        text('label', 'Section menu label'), text('signedInAs', 'Signed in as'), text('home', 'Home link'), text('files', 'Files link'),
        text('orders', 'Orders link'), text('reports', 'Sent reports link'), text('signOut', 'Sign out button'),
      ],
    },
    // A-21: the Home view's tiles. Added as new fields only; the names above are unchanged.
    text('helpUrl', 'Help link (the Help tile is hidden while this is empty)'),
    {
      type: 'object', name: 'home', label: 'Home view tiles',
      fields: [
        text('heading', 'Home heading'), text('newTab', 'Opens in a new tab'),
        {
          type: 'object', name: 'tiles', label: 'Tiles',
          fields: [
            { type: 'object', name: 'edit', label: 'Edit the website', fields: [text('title', 'Title'), longText('text', 'Description'), longText('note', 'Note')] },
            { type: 'object', name: 'files', label: 'Files', fields: [text('title', 'Title'), longText('text', 'Description')] },
            { type: 'object', name: 'orders', label: 'Orders', fields: [text('title', 'Title'), longText('text', 'Description')] },
            { type: 'object', name: 'reports', label: 'Sent reports', fields: [text('title', 'Title'), longText('text', 'Description')] },
            { type: 'object', name: 'report', label: 'Report a problem or change', fields: [text('title', 'Title'), longText('text', 'Description')] },
            { type: 'object', name: 'payments', label: 'Payments and refunds', fields: [text('title', 'Title'), longText('text', 'Description')] },
            { type: 'object', name: 'mailing', label: 'Mailing list', fields: [text('title', 'Title'), longText('text', 'Description'), longText('note', 'Note')] },
            { type: 'object', name: 'help', label: 'Help', fields: [text('title', 'Title'), longText('text', 'Description')] },
          ],
        },
      ],
    },
    {
      type: 'object', name: 'reports', label: 'Sent reports view',
      fields: [
        text('heading', 'Heading'), longText('intro', 'Intro'), text('none', 'No reports'), text('loadMore', 'Load more button'),
        text('newTab', 'Opens in a new tab'), text('received', 'Received label'), text('type', 'Type label'), text('page', 'Page label'),
        text('message', 'Message label'), text('screenshot', 'Screenshot label'), text('screenshotYes', 'Screenshot attached'),
        text('noScreenshot', 'No screenshot'), text('openIssue', 'Open issue link'), text('receivedByEmail', 'Received by email'),
        {
          type: 'object', name: 'types', label: 'Report type names',
          fields: [text('design', 'Design'), text('wording', 'Wording'), text('order', 'Order'), text('broken', 'Broken')],
        },
      ],
    },
    {
      type: 'object', name: 'files', label: 'Files',
      fields: [
        text('heading', 'Files heading'), text('none', 'No files'), text('noUploads', 'Product takes no uploads'),
        longText('editorList', 'Files set in the editor'), text('add', 'Add a file button'), longText('addHint', 'Add a file hint'),
        text('chooseFile', 'Choose a file button'), text('folder', 'Folder label'), text('songFolder', 'Song folder option'),
        text('newSongFolder', 'New song folder option'), text('newFolder', 'New song folder name label'),
        longText('newFolderHelp', 'New song folder help'), text('upload', 'Upload button'), text('cancel', 'Cancel button'),
        text('progress', 'Upload progress'), text('replaceQuestion', 'Replace question'), longText('replaceHelp', 'Replace help'),
        text('replace', 'Replace button'), text('keepOld', 'Keep the old file button'), text('delete', 'Delete button'),
        text('deleteQuestion', 'Delete question'), longText('deleteHelp', 'Delete help'), text('confirmDelete', 'Confirm delete button'),
        text('keepFile', 'Keep the file button'), text('download', 'Download link'), text('perusalHeading', 'Perusal scripts heading'),
        text('shownFor', 'Perusal shown on buy page'), text('notShown', 'Perusal not shown yet'), longText('missing', 'Perusal file missing'),
        text('songs', 'Song samples heading'), text('topLevel', 'Files at the top level'), text('recent', 'Recent changes heading'),
        text('noChanges', 'No changes yet'),
      ],
    },
    {
      type: 'object', name: 'refused', label: 'Refused before sending',
      fields: [
        longText('wrongType', 'Wrong type of file'), text('tooLarge', 'File too large'), text('empty', 'Empty file'),
        text('name', 'File name not allowed'), text('noFile', 'No file chosen'), text('songFolder', 'Song folder name not allowed'),
      ],
    },
    {
      type: 'object', name: 'changes', label: 'Recent changes wording',
      fields: [
        text('signInCodeSent', 'Sign-in code sent'), text('signInCodeFailed', 'Sign-in code not sent'),
        text('signInRefused', 'Sign-in refused'), text('signIn', 'Signed in'), text('signInFailed', 'Sign-in failed'),
        text('signOut', 'Signed out'), text('sessionRefused', 'Sign-in ended'), text('uploadStart', 'Started adding a file'),
        text('upload', 'Added a file'), text('replace', 'Replaced a file'), text('uploadAbort', 'Cancelled an upload'),
        text('delete', 'Moved a file to the trash'), text('download', 'Downloaded a file'), text('orderResend', 'Sent links again'),
        text('other', 'Other change'),
      ],
    },
    {
      type: 'object', name: 'orders', label: 'Orders',
      fields: [
        text('heading', 'Orders heading'), text('search', 'Search box label'), text('searchButton', 'Search button'),
        text('status', 'Status filter label'), text('allStatuses', 'All statuses'),
        {
          type: 'object', name: 'statuses', label: 'Status names',
          fields: [text('pending', 'Not paid yet'), text('paid', 'Paid'), text('fulfilled', 'Completed'), text('refunded', 'Refunded'), text('failed', 'Failed')],
        },
        text('none', 'No orders found'), text('loadMore', 'Load more button'), text('details', 'Show details button'),
        text('hideDetails', 'Hide details button'), text('date', 'Date column'), text('school', 'School column'),
        text('product', 'Product column'), text('amount', 'Amount column'), text('licence', 'Licence column'),
        text('noSchool', 'No school'), text('noLicence', 'No licence number'), text('buyer', 'Buyer label'),
        text('items', 'Items heading'), text('quantity', 'Quantity label'), text('licences', 'Licences heading'),
        text('emailed', 'What was emailed heading'), text('doneOn', 'Done on'), text('noSteps', 'Nothing recorded yet'),
        {
          type: 'object', name: 'steps', label: 'Fulfilment steps',
          fields: [
            text('licencePdf', 'Licence document'), text('downloadLinks', 'Download links'), text('buyerEmail', 'Buyer email'),
            text('ownerEmail', 'Owner email'), text('perusalCredit', 'Perusal discount code'), text('other', 'Another step'),
          ],
        },
        text('perusal', 'Perusal script line'), text('stripe', 'Open in Stripe'), text('newTab', 'Opens in a new tab'),
        text('noStripe', 'No Stripe page'), text('resend', 'Send links again button'), text('resendQuestion', 'Send links again question'),
        longText('resendHelp', 'Send links again help'), text('corrected', 'Corrected email box'), text('resendConfirm', 'Send the links button'),
        text('cancel', 'Cancel button'), text('sending', 'Sending'), text('linksHeading', 'Links heading'),
      ],
    },
    {
      type: 'object', name: 'messages', label: 'Messages',
      fields: [
        text('generic', 'Something went wrong'), text('network', 'Cannot reach the site'), text('loading', 'Loading'),
        text('retry', 'Try again'), text('uploadStopped', 'Upload stopped'), text('cancelled', 'Upload cancelled'), text('signedOut', 'Please sign in again'),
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
  templates: [home, listing, simple, workshops, videos, contact, report, manage],
};

export { textList };
