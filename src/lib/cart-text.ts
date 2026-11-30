// A-26: wording for the cart and the single purchase form page.
//
// NEW WORDING NEEDING CLIENT APPROVAL (DECISIONS.md [A-26], golden/allowlist.json). Each line can be changed in
// Site settings > Cart and checkout (optional `cart` object); the defaults here apply to any box left empty. The
// buy panel, form and performance wording that already exists (ui.performancesLabel, ui.extraPerformanceLabel,
// the checkout questions, ui.requestInvoiceLabel, ui.bankTransferInvoiceNote) is reused as it is.
// Pure module: no imports, so the pages and the unit tests can both use it.

export const CART_PAGE_TEXT = {
  /** Header link to the cart. */
  cartLinkLabel: 'Cart',
  /** Buy page: the button on every product. */
  addToCartLabel: 'Add to cart',
  /** Buy page: name of the thumbnail link that opens the full-size poster (followed by the product name). */
  viewPosterLabel: 'View the full-size poster',
  /** Buy page: shown under a product after it has been added. */
  addedLabel: 'Added to your cart.',
  viewCartLabel: 'View your cart',
  /** Cart page. */
  cartHeading: 'Your cart',
  continueLabel: 'Continue shopping',
  removeLabel: 'Remove',
  totalLabel: 'Total',
  checkoutLinkLabel: 'Continue to checkout',
  /** Purchase form page. */
  checkoutHeading: 'Checkout',
  orderHeading: 'Your order',
  changeCartLabel: 'Change your cart',
  payByCardLabel: 'Pay by card',
} as const;

export type CartPageTextKey = keyof typeof CART_PAGE_TEXT;
export type CartPageText = Record<CartPageTextKey, string>;

/** The wording with the editor's overrides (Site settings > Cart and checkout) applied; empty boxes use the defaults. */
export function cartPageText(over?: Partial<Record<string, string | null | undefined>> | null): CartPageText {
  const out = { ...CART_PAGE_TEXT } as CartPageText;
  for (const k of Object.keys(CART_PAGE_TEXT) as CartPageTextKey[]) {
    const v = over?.[k];
    if (typeof v === 'string' && v.trim()) out[k] = v.trim();
  }
  return out;
}
