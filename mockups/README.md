# Deliverable C — Static HTML/CSS Mockups

Seven homepage mockups, each a single self-contained HTML file (one inline CSS block, no JS, no build step). Open any file directly in a browser. All body copy, prices, facts, testimonials and contact details are **verbatim from Phase 1** (`phase1/content-inventory.md`); images load from the client's own live Wix CDN (`static.wixstatic.com`), so an internet connection shows the real photography — offline, the alt text and layout still hold up.

| # | File | Name | Direction in one line |
|---|------|------|----------------------|
| 1 | `01-curtain-call.html` | **Curtain Call** | Warm community-theatre: cream paper, curtain red, gold; feels like the joy of a school production. |
| 2 | `02-front-office.html` | **Front Office** | Modern SaaS-clean: white space, one sans family, a literal comparison table of all five shows — built for procurement-style evaluation. *Includes the musical detail page below a divider.* |
| 3 | `03-storybook.html` | **Storybook** | Editorial/storybook: numbered "chapters", drop caps, poster spreads, literary serif on soft paper — sells the stories and their morals. |
| 4 | `04-playbill.html` | **Playbill** | Bold theatre-poster: near-black, spotlight yellow, condensed uppercase, ticket-stub price tags — maximum stage energy. |
| 5 | `05-familiar.html` | **Familiar** | Least-friction evolution of today's site: same teal, black wordmark block, lowercase serif headings and colour-coded fact pills; only the structure changes. *Includes a show page.* |
| 6 | `06-classroom.html` | **Classroom** | Teacher-resource look: graph paper, primary colours, index-card show cards with a price stamp, sticky-note reviews, permission-slip form. |
| 7 | `07-show-finder.html` | **Show Finder** | Decision tool first: filter the five shows by featured roles, running time and time of year (pure CSS, no JavaScript), with Elisa as the "help me choose" person. |

## Rationales

**1. Curtain Call (warm community-theatre).** The buyer is choosing an emotional experience for their school as much as a product. This direction wraps the hard facts (price chips, fact chips on every card, inclusion checklist) in the warm palette and serif voice of community theatre, so the site *feels* like the memory the musical will create — while the utility strip keeps phone/email one glance away on every page. Safest all-audience option.

**2. Front Office (modern SaaS-clean).** A Head of Music comparing providers in a work browser tab wants density and zero friction. This is the most conversion-engineered direction: stat row in the hero ($200–$250 / 5 musicals / 60+ schools), a real side-by-side comparison table, and a detail page with a sticky buy panel listing exactly what the licence includes. Ruthlessly clear; least theatrical.

**3. Storybook (editorial).** EPmusic's differentiator is that the shows are *stories with morals written by a teacher*. This direction makes that the design: each show is a chapter with a drop-cap synopsis excerpt and its moral pulled out as marginalia, with Elisa billed as the author on the cover. Most distinctive brand voice; slightly longer scroll to reach all five shows.

**4. Playbill (bold theatre-poster).** Treats the homepage as the foyer wall: five posters under stage light, prices on ticket stubs, reviews as pull-quote raves. Strongest visual memory between the buyer's comparison tabs; the dark theme is the boldest departure and should be tested against the persona's preference for straightforward pages.

**5. Familiar (least-friction evolution).** Keeps everything a returning school recognises from today's site: the teal palette, the black "EPmusic" wordmark block with the serif "Primary School Musicals" line, the big lowercase serif headings ("about.", "musicals.", "contact."), full-bleed stage photography and the colour-coded fact pills from the show pages. Only the structure changes: price and facts move onto the musicals list, Elisa joins the hero, phone and email go into the header, and the entry popup and login are removed. The Google rating the current site already shows moves into the trust strip. This is the lowest-risk choice for the client to approve and for existing customers to adjust to. One change from today: mustard and dusty-pink pills switch to dark text, because white text on them fails contrast.

**6. Classroom (teacher-resource).** Uses the visual language teachers already trust from well-made classroom resources: graph paper, bright primary colours, rounded type, index-card show cards with dotted-leader facts and a price stamp, a tick-box inclusions list, sticky-note reviews, and a "permission slip" enquiry form. It signals "made by a teacher, for teachers" before a word is read, which is EPmusic's real differentiator. The theme tabs on each card ("Anti-bullying", "Self-discovery"…) are derived from each show's stated moral or themes.

**7. Show Finder (decision tool first).** The buyer arrives with constraints (how many children need a part, how long the show can run, whether it's for Christmas), so the homepage opens as a finder rather than a brochure. Filter pills narrow the five shows instantly using radio buttons and CSS `:has()`, with no JavaScript. Every result carries price and facts. Elisa sits beside the finder as the "help me choose" person, with a verbatim review about her doing exactly that. It is the most functional direction and the least decorative. The filter labels are UI wording derived from the show facts.

## Buyer-persona compliance (all seven mockups)

| Rule | How it's met |
|---|---|
| Price without click-through | Price on every musical card/row/poster **and** a $200–$250 anchor in the hero of each mockup. |
| Writer/owner as a real person, first screen | Elisa's photo + name + role ("Principal writer/composer") + verbatim bio line in the first screen of every mockup (Show Finder: beside the finder heading). |
| Direct enquiry path on every page | Phone `+61 414 697 761` and `epmusicmail@gmail.com` in a persistent top strip on every mockup, repeated in footer; enquiry form (verbatim field set) on-page. |
| Scannable musical selection | Title, one-line synopsis hook, ages, duration, featured roles, song count and price per show — chips, table columns, colophon strips or labelled lines per direction. |
| No jargon, no unexplained icons | Plain-language nav (Our Musicals / Pricing & Buy / Workshops / Reviews / Our Team / Blog / Contact); every icon glyph is decorative and paired with text. |
| Trust signals | "Since 2017", "60+ schools across Australia, NZ & India", "Royalty free — we do NOT take a percentage of your ticket sales", verbatim school-attributed testimonials, full what's-included licence list. |

## Hosted review page

The seven mockups are published together as a private page with an index and an "All mockups" button on each mockup: https://claude.ai/artifact/WwDrAaJMjNuQPJJN9bm9jG (share it from its Share menu for the client to view). Its source is in [`gallery/`](gallery/): run `python3 gallery/build.py` to rebuild `gallery/dist/` (open `dist/index.html` locally). The mockup files in this folder are unchanged; only the built copies carry the back button.
