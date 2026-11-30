# Deliverable H (part): the cart API (task C-20)

The cart lives in the browser (page task A-26). The server never trusts it: every request is checked against the catalogue
and the settings, and prices, names and the currency come from the catalogue only. This file is what the cart page posts
and what it gets back. Code: `src/lib/cart.ts` (rules, metadata, order lines), `src/lib/checkout.ts` (`buildCartCheckout`).

## Which request shape

| The body has | It is |
|---|---|
| a non-empty `sku` | the **single-product request** (C-02 to C-19), unchanged. An `items` field next to it is ignored. Cached pages, the perusal card, the invoice form and the extra-licence-by-number path keep using it. |
| `items` and no `sku` | a **cart** (this file). |

## `POST /api/checkout` (pay by card)

Send JSON (`content-type: application/json`), or a form post with `accept: application/json` and `items` as a JSON
string. A form post without that header gets plain text (one message per line) and a 303 to Stripe on success.

```jsonc
{
  "items": [
    { "sku": "the-prize-complete-musical-package", "performances": 4 },   // package: 2 to 6 (settings), optional
    { "sku": "the-talent-show-musical-package", "performances": 3 },
    { "sku": "it-s-a-jungle-out-there-choreography-video" },
    { "sku": "perusal-scripts-1", "musical": "whenigrowup" }            // perusal: the musical's slug, required
  ],
  // the C-17 answers, ONCE per order (same names, rules and messages as the single-product request):
  "school": "...", "contactName": "...", "email": "...", "howHeard": "google|social|school|email|other",
  "howHeardOther": "...",               // only for "other"
  "performanceDates": "...", "performanceVenue": "..."   // kept only when the cart has a package
}
```

Rules for `items` (all checked, every problem reported at once):

- 1 to 8 lines. Each product at most once (no quantities). For a perusal script the product is the script of one
  musical, so the scripts of two different musicals are two products.
- At most one package per musical.
- `performances` is per package: a whole number; above `maxPerformances` (6) is refused; below the included count (2)
  is treated as the included count; ignored when Site settings turn the performance count off. Other kinds ignore it.
- A perusal line needs `musical`, which must be one of the perusal product's mapped musicals. Other kinds ignore it.
- A perusal script together with the package of the same musical is refused (the perusal fee is credited against the package).
- The Additional Performing Rights Licence cannot be a cart line (extra performances are bought with `performances` on a
  package; extra performances after buying stay on the invoice form with the licence number, single-product request).
- Unknown or unavailable products are refused. Any other field on a line (price, name, quantity...) is ignored.

### 200

`{ "url": "https://checkout.stripe.com/..." }`: send the browser there.

The Stripe page shows one line per product (a perusal line described with its musical) and, for each package with extra
performances, one "Additional Performing Rights Licence" line (quantity = the extra performances, described with that
package's musical). Promotion codes are allowed (the perusal credit). The contact email is fixed on Stripe's page.
A buyer who cancels goes back to `/shopprimaryschoolmusicals/`.

### 400 (field errors)

```jsonc
{
  "error": "all messages, one per line",
  "errors": { "<field>": "message" },
  "codes":  { "<field>": "code" }       // carts only; the single-product request has no `codes`
}
```

`<field>` is `items` (the whole cart), `items.<i>` (line `i`, 0-based in the posted list), `items.<i>.performances`,
`items.<i>.musical`, or an answer name (`school`, `contactName`, `email`, `howHeard`, `howHeardOther`, `performanceDates`,
`performanceVenue`, with the C-17 messages).

| Code | Field | Message (CART_TEXT, new wording needing client approval unless marked) |
|---|---|---|
| `bad_items` | `items` or `items.<i>` | Sorry, we could not read your cart. Please reload the page and try again. |
| `empty` | `items` | Your cart is empty. |
| `too_many` | `items` | Your cart can hold up to 8 items. |
| `not_available` | `items.<i>` (or `.performances` when extra performances cannot be priced) | That product is not available. (existing wording) |
| `not_in_cart` | `items.<i>` | That product cannot be bought from the cart. |
| `duplicate` | `items.<i>` (the later one) | That product is already in your cart. |
| `package_per_musical` | `items.<i>` | Your cart already has a package for {musical}. |
| `perusal_with_package` | `items.<i>` (the perusal line) | The perusal script for {musical} is not needed because its package is in your cart (the perusal fee is credited against the package). Please remove the perusal script. |
| `musical_required` | `items.<i>.musical` | Please choose a musical. (existing C-14 wording) |
| `musical_unavailable` | `items.<i>.musical` | That musical is not available as a perusal script. (existing C-14 wording) |
| `performances` | `items.<i>.performances` | Performances must be a whole number of 1 or more. / Performances cannot be more than 6. (existing wording) |

`{musical}` is the musical's title from content. 500: "Checkout is not available right now." (plain text), as before.

## `POST /api/invoice-request` (bank-transfer invoice for the same cart)

The same `items` and answers, plus the invoice form's fields (`cf-turnstile-response`, optional `message`). Order of
checks as C-08: Turnstile, validation, rate limit, then Stripe. One DRAFT invoice is made with the same lines as the
Checkout Session would have (one per product, one extra-performance line per package), bank-transfer wording and bank
details from Site settings as C-19 left them. Success: `{ "ok": true }` (JSON) or 303 to `/request-invoice?sent=1`.
Cart problems: 400 with `{ error, errors, codes }` to a JSON caller, else plain text. The owner email lists each product
(with its performances, or the chosen musical in brackets for a perusal script). When Elisa marks it paid, `invoice.paid`
fulfils every line with the same code as a card payment.

## What the buyer receives

One buyer email (to the contact email): the order's details once, then a section per product in cart order (product,
musical, performances, licence number and expiry, the chosen perusal musical, the choreography playlist, its download
links, its licence note, its perusal credit code), then the invoice link. Every licence PDF is attached. Each package has
its own licence (own number from the per-year counter, its own performances count). One owner email lists every line
with its licence number, codes, playlist and files sent.

## Stripe metadata (for reference)

`orderId`, `sku` (the first line, for older readers), `performances` (the first package's count, else 1),
`includedPerformances`, `items` (the count) and `item_1` .. `item_<n>`, each `sku|performances|musical` (empty parts when
a line has none, e.g. `perusal-scripts-1||whenigrowup`), plus the C-17 answers: at most 21 keys, every value under 500
characters. The webhook rebuilds a missing order from these lines with the same rules (a malformed or refused cart fails
the delivery so Stripe retries; nothing is guessed).

## Stored order

`orders.items_json` holds one item per product line (`{ sku, quantity: 1, unitAmount, performances? (package),
musical? (perusal) }`), each package with extras followed by `{ sku: <licence sku>, quantity, unitAmount, extraFor:
<package sku> }`. Older orders (one product, extras without `extraFor`) still read. `orders.licence_number` is the first
package's licence; the `licences` table has one row per package. `orders.perusal_musical` is the first perusal line's musical.
