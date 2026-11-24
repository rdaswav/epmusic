import type { Collection } from 'tinacms';
import { text, longText, textList, developerNote } from './shared';

export const settings: Collection = {
  name: 'settings',
  label: 'Site settings',
  path: 'content/settings',
  format: 'json',
  ui: { global: true, allowedActions: { create: false, delete: false } },
  fields: [
    text('siteName', 'Site name', { required: true }),
    text('tagline', 'Tagline under the name'),
    {
      type: 'object', name: 'contact', label: 'Phone, email and social links',
      fields: [
        text('phone', 'Phone (as shown)'),
        text('phoneHref', 'Phone (for tap-to-call, e.g. tel:+61414697761)'),
        text('phoneLabel', 'Label before the phone number'),
        text('email', 'Email'),
        text('emailLabel', 'Label before the email address'),
        text('instagram', 'Instagram link'),
        text('facebook', 'Facebook link'),
        text('youtube', 'YouTube link'),
      ],
    },
    {
      type: 'object', name: 'ui', label: 'Menu and link labels',
      description: 'Short labels used by the menu button and for screen readers.',
      fields: [
        text('menuLabel', 'Menu button (opens the menu)'), text('closeLabel', 'Menu button (closes the menu)'),
        text('primaryNavLabel', 'Screen-reader name of the main menu'), text('footerNavLabel', 'Screen-reader name of the footer menu'),
        text('socialNavLabel', 'Screen-reader name of the social links'),
        text('instagramLabel', 'Instagram link text'), text('facebookLabel', 'Facebook link text'), text('youtubeLabel', 'YouTube link text'),
        text('mailingListLabel', 'Screen-reader name of the email box'),
        text('buyLabel', 'Default buy button text (when a product has none of its own)'),
        text('performancesLabel', 'Buy panel: label above the number of performances'),
        text('extraPerformanceLabel', 'Buy panel: text after the extra performance price (e.g. "per extra performance")'),
        text('requestInvoiceLabel', 'Buy panel: link text for requesting an invoice'),
        text('breadcrumbLabel', 'Screen-reader name of the breadcrumb trail'),
      ],
    },
    {
      type: 'object', name: 'nav', label: 'Menu', list: true,
      ui: { itemProps: (item) => ({ label: item?.label }) },
      fields: [text('label', 'Label', { required: true }), text('href', 'Link', { required: true }), { type: 'boolean', name: 'inFooter', label: 'Footer only' }],
    },
    {
      type: 'object', name: 'trust', label: 'Trust strip', list: true,
      description: 'Short facts shown near the top of the home page.',
      ui: { itemProps: (item) => ({ label: item?.text }) },
      fields: [text('text', 'Text', { required: true })],
    },
    {
      type: 'object', name: 'factLabels', label: 'Labels on the musical facts',
      fields: [text('ages', 'Ages'), text('duration', 'Duration'), text('featuredRoles', 'Featured roles'), text('ensembleSize', 'Ensemble size'), text('songs', 'Songs'), text('cost', 'Cost')],
    },
    longText('royaltyNote', 'Royalty-free note'),
    {
      type: 'object', name: 'mailingList', label: 'Mailing list sign-up',
      fields: [longText('text', 'Invitation text'), text('placeholder', 'Email box hint'), text('button', 'Button'), text('kitFormId', 'Kit form ID', { description: developerNote })],
    },
    {
      type: 'object', name: 'enquiryForm', label: 'Enquiry form',
      fields: [
        text('intro', 'Line above the form'),
        text('nameLabel', 'Name field label'), text('emailLabel', 'Email field label'), text('subjectLabel', 'Subject field label'),
        text('performancesLabel', 'Performances field label'), text('messageLabel', 'Message field label'),
        text('submit', 'Send button'), text('success', 'Message after sending'), text('error', 'Message when sending fails'),
      ],
    },
    text('copyright', 'Footer copyright line'),
    {
      type: 'object', name: 'licence', label: 'Performing Rights Licence options',
      description: 'Controls what the automatic licence includes. Wording of the conditions is on each licence product.',
      fields: [
        { type: 'boolean', name: 'performanceCount', label: 'Let schools choose how many performances at checkout' },
        { type: 'number', name: 'maxPerformances', label: 'Most performances selectable' },
        { type: 'number', name: 'includedPerformances', label: 'Performances included with a package' },
        { type: 'boolean', name: 'datesAndVenue', label: 'Ask for performance dates and venue' },
        { type: 'boolean', name: 'extraLicenceByNumber', label: 'Extra licences quote the original licence number' },
        { type: 'boolean', name: 'perusalCredit', label: 'Perusal script purchase emails a credit code' },
        { type: 'number', name: 'validityMonths', label: 'Licence valid for (months)' },
        { type: 'number', name: 'perusalCreditMonths', label: 'Perusal credit code valid for (months). Leave empty for no expiry' },
        { type: 'image', name: 'signature', label: 'Signature image on the licence' },
        { type: 'boolean', name: 'fillInsertNumber', label: 'Fill in "(INSERT NUMBER)" in the conditions with the included performances' },
      ],
    },
    {
      type: 'object', name: 'business', label: 'Business details on invoices',
      fields: [
        text('legalName', 'Business name'), text('abn', 'ABN'),
        { type: 'boolean', name: 'gstRegistered', label: 'Registered for GST (invoices become tax invoices)' },
      ],
    },
    {
      type: 'object', name: 'emails', label: 'Order emails',
      description: 'Wording of the emails sent after a purchase. Leave a box empty to use the standard wording. You can use {musical}, {school}, {licenceNumber}, {expiryDate} (licence expiry), {linksExpiry} (download links expiry) and {orderId}.',
      fields: [
        text('buyerSubject', 'Buyer email: subject'), longText('buyerIntro', 'Buyer email: opening line'),
        longText('buyerLinksNote', 'Buyer email: note above the download links'),
        longText('buyerLicenceNote', 'Buyer email: licence note'),
        text('buyerInvoiceNote', 'Buyer email: line before the invoice link'),
        text('buyerInvoiceFallback', 'Buyer email: line when the invoice link is not ready'),
        text('buyerSignoff', 'Buyer email: sign-off'),
        longText('buyerPromoNote', 'Buyer email: perusal credit code line (use {promoCode} and {creditAmount})'),
        text('resendSubject', 'Resent links email: subject'), longText('resendIntro', 'Resent links email: opening line'),
        text('ownerSubject', 'Owner notification: subject'),
      ],
    },
    {
      type: 'object', name: 'features', label: 'Optional features', description: developerNote,
      fields: [{ type: 'boolean', name: 'musicalsFilter', label: 'Musicals filter' }, { type: 'boolean', name: 'comparisonTable', label: 'Comparison table' }],
    },
    textList('copyFlags', 'Wording to review', { description: 'Notes from the site audit about out-of-date wording. Not shown on the site.' }),
  ],
};
