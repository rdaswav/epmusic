# Deliverable A — Design System Spec

**Project:** EPmusic (www.epmusic.com.au) redesign
**Depends on:** `phase1/content-inventory.md`
**Constraint:** redesign only — all copy verbatim from Phase 1; Wix hosting + existing checkout retained.

---

## 1. Design principles (derived from the buyer persona)

1. **Facts before flourish.** Price, ages, cast size, duration are first-class UI, never buried in prose. Every musical card carries the full fact set.
2. **A person, not a company.** Elisa (writer/composer, founded EPmusic 2017) appears with photo + name + one-line bio within the first screen of the homepage and every musical page.
3. **One enquiry path, everywhere.** Phone `+61 414 697 761` and email `epmusicmail@gmail.com` visible in the header/footer of every page, plus a short enquiry form in the global footer.
4. **School-buyer trust up front.** Testimonials (with school names), "since 2017", the 60+ client-school count, and what-the-price-includes appear on the homepage without scrolling past the fold more than once.
5. **Plain words.** Nav labels are task-shaped ("Our Musicals", "Pricing & Buy", "Contact"); no unexplained icons; every icon gets a text label.

---

## 2. Design tokens

```json
{
  "$schema": "design-tokens/epmusic/v1",
  "color": {
    "brand": {
      "ink":        { "value": "#22223B", "usage": "headings, body on light, footer background" },
      "curtain":    { "value": "#B23A48", "usage": "primary CTA, price highlights, active states" },
      "curtain-dark": { "value": "#8E2E3A", "usage": "CTA hover/pressed" },
      "spotlight":  { "value": "#F4B942", "usage": "accents, review stars, highlights — never body text" },
      "stage-blue": { "value": "#3A6EA5", "usage": "links, secondary buttons, info accents" }
    },
    "neutral": {
      "paper":      { "value": "#FDFBF7", "usage": "page background" },
      "card":       { "value": "#FFFFFF", "usage": "card surfaces" },
      "mist":       { "value": "#ECE9E2", "usage": "section alternation, dividers, table stripes" },
      "slate":      { "value": "#5A5A72", "usage": "secondary text, captions" },
      "line":       { "value": "#D8D4CA", "usage": "borders, input outlines" }
    },
    "feedback": {
      "success":    { "value": "#2E7D5B", "usage": "form success" },
      "error":      { "value": "#B3261E", "usage": "form validation errors" }
    },
    "contrast-notes": "ink on paper 13.2:1; curtain on paper 6.0:1; white on curtain 5.5:1; white on ink 14.7:1; slate on paper 6.4:1 — all AA at body size. spotlight is decorative only (2.0:1 on paper)."
  },
  "font": {
    "display": { "value": "\"Fraunces\", \"Georgia\", serif", "usage": "H1–H2, show titles, prices" },
    "body":    { "value": "\"Inter\", \"Segoe UI\", system-ui, sans-serif", "usage": "body, UI, forms, H3–H6" },
    "fallback-note": "Both families are free (Google Fonts); self-host WOFF2 for CWV."
  },
  "typescale": {
    "ratio": 1.25,
    "steps": {
      "xs":   { "value": "0.8rem",   "usage": "captions, fine print, licence notes" },
      "sm":   { "value": "0.9rem",   "usage": "meta labels, attribution lines" },
      "base": { "value": "1rem",     "usage": "body copy (16px)" },
      "md":   { "value": "1.25rem",  "usage": "lead paragraphs, card titles" },
      "lg":   { "value": "1.563rem", "usage": "H3 / section intros" },
      "xl":   { "value": "1.953rem", "usage": "H2 / section headings" },
      "2xl":  { "value": "2.441rem", "usage": "H1 mobile" },
      "3xl":  { "value": "3.052rem", "usage": "H1 desktop, hero price" }
    },
    "line-height": { "body": 1.6, "heading": 1.15 }
  },
  "space": {
    "unit": "0.25rem",
    "scale": { "1": "0.25rem", "2": "0.5rem", "3": "0.75rem", "4": "1rem", "6": "1.5rem", "8": "2rem", "12": "3rem", "16": "4rem", "24": "6rem" },
    "section-padding": { "mobile": "3rem", "desktop": "6rem" },
    "container-max": "72rem",
    "prose-max": "42rem"
  },
  "breakpoints": {
    "sm": { "value": "40rem",  "usage": "≥640px — 2-col cards" },
    "md": { "value": "48rem",  "usage": "≥768px — nav expands, fact panels go horizontal" },
    "lg": { "value": "64rem",  "usage": "≥1024px — 3-col cards, sidebars" },
    "xl": { "value": "80rem",  "usage": "≥1280px — container max reached" },
    "note": "Mobile-first; base styles are the mobile layout."
  },
  "radius": { "sm": "0.25rem", "md": "0.5rem", "lg": "1rem", "pill": "999px" },
  "shadow": {
    "card":  { "value": "0 1px 3px rgba(34,34,59,.08), 0 4px 16px rgba(34,34,59,.06)" },
    "hover": { "value": "0 4px 12px rgba(34,34,59,.12), 0 12px 32px rgba(34,34,59,.10)" }
  },
  "motion": { "fast": "150ms ease", "base": "250ms ease", "reduced-motion": "respect prefers-reduced-motion: disable transforms, keep opacity" }
}
```

---

## 3. Component inventory

| Component | Purpose (one line) |
|---|---|
| **Header / nav bar** | Logo + 6 plain-language links + always-visible phone number and "Enquire" button; collapses to hamburger < md. |
| **Utility contact strip** | Slim bar above nav: phone, email, "Aussie musicals for primary schools since 2017" — the every-page enquiry path. |
| **Hero (home)** | One-sentence value proposition (verbatim-derived heading), production photo, primary CTA "See the musicals" + price anchor "Complete packages from $200 — no royalties". |
| **Founder card** | Elisa's photo, name, role, 1–2 verbatim bio sentences, link to Our Team — first screen of home and sidebar of musical pages. |
| **Musical card** | Poster, title, fact chips (ages · duration · roles · songs), price, one-line synopsis hook, "View musical" CTA — the core comparison unit. |
| **Fact panel** | Definition-list strip on musical detail: Ages / Duration / Featured Roles / Ensemble Size / Songs / Cost (verbatim values). |
| **Price/inclusions box** | "$250 — includes:" checklist (verbatim inclusion list), royalty-free callout, Buy button to existing Wix product page. |
| **Testimonial block** | Quote + name / role / school / city (verbatim); single spotlight variant and 3-up grid variant. |
| **Trust bar** | Row of plain-text stats: years in operation, schools count, states served, "royalty-free" — no unexplained icons. |
| **Enquiry form** | Verbatim field set from Phase 1 (Name and name of school / Email / Subject / Number of performances / Message) + phone/email alternatives beside it. |
| **Client-school list** | Alphabetised, state-grouped columns of the verbatim school list. |
| **Video embed** | Facade thumbnail (click loads YouTube iframe) with visible text title. |
| **Audio sample list** | Track name + native `<audio>` control per song sample. |
| **Blog card / article** | Thumbnail, title, date, read-time; article template with prose max-width. |
| **Footer** | Contact block (phone/email/social with labels), mailing-list signup (verbatim strip copy), nav repeat, copyright. |
| **Breadcrumb** | "Musicals → It's A Jungle Out There" on detail/product-adjacent pages. |
| **Sticky mobile CTA** | On musical detail pages < md: pinned bar with price + "Buy" + "Ask a question". |

---

## 4. Page map — old URL → new page

Wix constraint: existing URLs should be preserved where possible (Wix allows editing page slugs but 301s are limited) — the map below shows the *information architecture* target; if a URL can't change, keep the old slug and apply the new template.

| Current URL | New page (template) | Action |
|---|---|---|
| `/` | Home (new: hero, trust bar, musical cards ×5 with prices, founder card, testimonial spotlight, enquiry footer) | Redesign; "about." copy kept verbatim in an "About EPmusic" section |
| `/musicals` | Our Musicals (comparison grid of full musical cards) | Redesign — add fact chips + price at grid level (fixes persona gap) |
| `/itsajungleoutthere` | Musical detail (standard template) | Retemplate |
| `/whenigrowup` | Musical detail | Retemplate |
| `/the-prize` | Musical detail | Retemplate |
| `/the-talent-show` | Musical detail | Retemplate |
| `/christmasmusical` | Musical detail | Retemplate |
| `/shopprimaryschoolmusicals` | Pricing & Buy (price table + product cards) | Retemplate; keep Wix Stores checkout |
| `/product-page/*` (×11) | Wix Stores product pages | Keep as-is (checkout constraint); restyle via Wix theme to match tokens |
| `/ourteam` | Our Team | Retemplate (add Laura's role caption — flagged, needs client copy decision) |
| `/workshops` | Workshops | Retemplate |
| `/reviews` | Reviews | Retemplate into testimonial grid |
| `/ourclients` | **Consolidate into Reviews** as "Schools we've worked with" section (single trust destination); keep URL as anchor/redirect | Consolidate |
| `/contact-8` | Contact | Retemplate; fix duplicate `<title>` |
| `/videos` | Videos | Retemplate with facade embeds |
| `/submissions` | Submissions (writers) | Keep, demote to footer nav — not a buyer page |
| `/credits` | Credits | Keep, demote to footer nav; add to sitemap |
| `/blog`, `/post/*` | Blog (Wix Blog restyled) | Keep structure |

**Nav proposal (7 items max):** Our Musicals · Pricing & Buy · Workshops · Reviews · Our Team · Blog · Contact — plus persistent phone number. Footer nav: Videos · Our Clients (anchor) · Submissions · Credits.

---

## 5. Accessibility baseline

- WCAG 2.2 AA contrast (see token contrast-notes); focus rings 2px `stage-blue` offset 2px; all interactive targets ≥ 44px on touch; single H1 per page; skip-to-content link; form fields with visible `<label>`s (placeholders never the only label); YouTube facades keyboard-operable.
