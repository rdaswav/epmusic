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
