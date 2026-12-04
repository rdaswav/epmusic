# Sample Performing Rights Licence PDFs

For client review (tasks H2-06 and C-15). All use made-up order data (school "Sample Primary School", fake licence numbers) and the real licence wording from `content/products/`.

- `licence-package.pdf`: the licence issued with a musical package (The Prize), the standard two performances: the conditions say TWO and TWICE.
- `licence-package-4.pdf`: the same package bought for four performances: the conditions say FOUR and FOUR TIMES.
- `licence-extra.pdf`: an Additional Performing Rights Licence for one extra performance that amends licence EP-2026-0001, with no dates entered, so the dates and venue lines are blank.
- `renders/`: PNG pictures of each page, for a quick look.

What to check:

- The layout follows the client's template (`deliverables/licence-template/`): title, school, dates, venue, date of issue, the note about missing information, title of the musical, "Licence issued by" with the email and website, then the numbered conditions. The conditions are the client's template wording, printed exactly as the licence product holds them in the editor; only the number words change with the number of performances paid for.
- The look follows the site: teal header with the EPmusic wordmark block, deep-teal title band, mint field panels. The PDF uses the built-in Times (the site's Fraunces headings) and Helvetica (the site's Jost text), because the site's font files cannot be embedded in a PDF.
- Labels not in the template (Licence number, Date of expiry, Performances licensed, Amends licence, Signature) are kept in `LICENCE_TEXT` in `src/lib/licence-pdf.ts`.
- Which extra lines appear follows Site settings > Performing Rights Licence options (performance count, signature). The ABN line appears once an ABN is entered in Business details.
- The signature image (Site settings) is printed above a signature line when chosen; otherwise there is no signature area, as in the template.
- Package licences print the conditions held on the Additional Performing Rights Licence product, because the package products carry only a short summary.

To regenerate (needs Node 22 or newer):

    pnpm samples:licence

The PNG renders were made with `pdftoppm -r 90 -png <file>.pdf renders/<file>`.

## Sample invoice and receipts

For client review (task C-23, issue #35). Made-up school, order numbers and (if none are set yet) bank details, with the real renderer and the current business settings.

- `invoice-bank-transfer.pdf`: the invoice for a school that pays by bank transfer: invoice number, date of issue, due date, who it is billed to, the dates and venue, the line at the catalogue price, the amount due, the GST wording, the bank details and the "issued by" block.
- `receipt-card.pdf`: the receipt for a card payment, with the licence number, the date paid and the payment method.
- `receipt-cart.pdf`: a receipt for a cart with several lines and a promotion code credit, to show the table.
- `renders/`: PNG pictures of each page.

What to check:

- It follows the Performing Rights Licence: the teal header with the EPmusic wordmark (as on the licence), the deep-teal title band, mint field panels and the "issued by" block. Built-in Times and Helvetica again.
- The content is what the Stripe invoice carries today: the school, the contact, the dates and venue, the ABN (once it is in Business details), the lines at catalogue prices, the total, the GST wording ("No GST has been charged." until the business is GST registered, then the document is titled TAX INVOICE) and the bank details.
- Labels (INVOICE NUMBER, DATE DUE, HOW TO PAY and so on) are new wording needing the client's approval (`INVOICE_PDF_TEXT` in `src/lib/invoice-pdf.ts`).
- These are not sent to buyers yet. Wiring them into the emails waits for the client's confirmation of the design (see `DECISIONS.md [C-23]`).

To regenerate (needs Node 22 or newer):

    pnpm samples:invoice

PNG renders: `pdftoppm -r 90 -png <file>.pdf renders/<file>`.

## Sample order emails

Also for H2-06. Made-up order (school "Sample Primary School", fake links and licence number), rendered by the real email code with the current Site settings > Order emails.

- `email-buyer.html`: the buyer email as it is sent (open in a browser). `email-buyer.txt` is its plain-text version, with the subject.
- `email-owner.txt`: the notification to the owner (includes the buyer's email address and school).

What to check:

- The wording is new, not site copy, and needs the client's approval. The standard wording is in `EMAIL_TEXT` in `src/lib/email.ts`; the client can override each line in Site settings > Order emails. Placeholders: `{musical}`, `{school}`, `{licenceNumber}`, `{expiryDate}` (licence expiry), `{linksExpiry}` (download links expiry), `{orderId}`.
- The styling is plain black on white; brand styling waits for Track S.
- The licence PDF is attached to the real email as `<licence number>.pdf` (not shown in the samples). Choreography and perusal purchases get the same email without the licence parts.

To regenerate:

    pnpm samples:email
