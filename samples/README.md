# Sample Performing Rights Licence PDFs

For client review (task H2-06). Both use made-up order data (school "Sample Primary School", fake licence numbers) and the real licence wording from `content/products/`, printed exactly as the editor holds it.

- `licence-package.pdf`: the licence issued with a musical package (The Prize, 4 performances).
- `licence-extra.pdf`: an Additional Performing Rights Licence that amends licence EP-2026-0001.

What to check:

- The conditions are the client's wording, unchanged. "(INSERT NUMBER)" is printed as it appears in the content (H2-03 default: copy stays verbatim). Turning on "Fill in (INSERT NUMBER)" in Site settings replaces it with the number of included performances.
- The labels (Licence number, Musical, Licensee, Performances licensed, Date of issue, Expiry date, Amends licence, Conditions, Signature) are new wording, kept in `LICENCE_TEXT` in `src/lib/licence-pdf.ts`.
- Which fields appear follows Site settings > Performing Rights Licence options (performance count, dates and venue). The ABN line appears once an ABN is entered in Business details.
- The signature is a line here. When an image is chosen in Site settings it is printed above the line.
- The layout is deliberately plain. Package licences currently print the conditions held on the Additional Performing Rights Licence product, because the package products carry only a short summary.

To regenerate (needs Node 22 or newer):

    pnpm samples:licence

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
