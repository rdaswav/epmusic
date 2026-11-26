# EPmusic Website Redesign — Spec & Mockups

Redesign package for [www.epmusic.com.au](https://www.epmusic.com.au) (EPmusic — Primary School Musicals, Australia). Redesign only: all copy is preserved verbatim, and the existing Wix platform + checkout are retained.

## Contents

| Deliverable | File | What it is |
|---|---|---|
| **Phase 1** | [`phase1/content-inventory.md`](phase1/content-inventory.md) | Full content & structure audit: all 33 live URLs, verbatim copy, images, forms, payment elements, internal links, and 23 flagged ambiguities/defects. |
| **A** | [`deliverables/A-design-system-spec.md`](deliverables/A-design-system-spec.md) | Design system: principles, JSON design tokens (colour, type, spacing, breakpoints), component inventory, old→new page map. |
| **B** | [`deliverables/B-seo-checklist.md`](deliverables/B-seo-checklist.md) | SEO checklist: title/meta patterns, heading rules, alt-text convention, schema.org (Organization/Product/Article), Core Web Vitals, internal linking, URL strategy. |
| **C** | [`mockups/`](mockups/) | Seven self-contained HTML mockups (open directly in a browser, no setup): **Curtain Call**, **Front Office** (incl. show page), **Storybook**, **Playbill**, **Familiar** (closest to today's site, incl. show page), **Classroom**, **Show Finder**. See [`mockups/README.md`](mockups/README.md) for rationales and the buyer-persona compliance matrix. |
| **D** | [`deliverables/D-build-handoff-spec.md`](deliverables/D-build-handoff-spec.md) | Build handoff for the implementation agent: stack recommendation, page-by-page content→component mapping, interactions/states, acceptance checklist, out-of-scope list. *(Stack and scope superseded by F; page mapping still applies.)* |
| **E** | [`deliverables/E-platform-options.md`](deliverables/E-platform-options.md) | Research record (decided: Stripe + TinaCMS). Platform options for leaving Wix: hosting, client editing (CMS), payments and digital delivery, cost comparison, recommendation, Wix exit checklist, open questions for the client. |
| **F** | [`deliverables/F-build-plan.md`](deliverables/F-build-plan.md) | Final decisions (Astro + Cloudflare + TinaCMS + Stripe), repo layout, dependency tracks (design-neutral until the skin track), cheap sub-agent roster, and the `/build` loop. Live state in [`BUILD_STATUS.md`](BUILD_STATUS.md); agent rules in [`CLAUDE.md`](CLAUDE.md). |

## How to review the mockups

Download any file in `mockups/` and open it in a browser — images are embedded, so they work offline. Each file's header comment carries its one-paragraph rationale.

## Ground rules honoured throughout

- No copy was changed, paraphrased or corrected (typos and inconsistencies are catalogued in Phase 1 §8 for the client to decide on).
- Wix + existing checkout retained; Deliverable D's stack recommendation is "rebuild inside Wix", with a clearly-gated static-site fallback.
- Every buyer-persona rule from the brief (price without click-through, visible founder, enquiry path on every page, scannable musical facts, no jargon, school-buyer trust signals) is implemented in all four mockups.

## Links

- Client proposal (Claude Doc, private): https://claude.ai/artifact/SgS3meudtdTxW2N4TjviBG
- Mockups review page (private; open `index.html` locally for the same thing): https://claude.ai/artifact/WwDrAaJMjNuQPJJN9bm9jG

## Picking this up in a new session

1. Everything is on `main` of `rdaswav/epmusic`. Start the session from `main`; the session works on its own branch and opens a pull request back into `main`.
2. A new session starts with no memory of past conversations. It reads `CLAUDE.md` automatically; point it at `BUILD_STATUS.md` (what's done, what needs a human or a decision) and `deliverables/F-build-plan.md` (the plan and the agent roster).
3. `/build` runs the build through its dependency graph (add a track letter to limit it); `.claude/agents/` holds the sub-agents.
4. The proposal doc and the mockups page above live in the claude.ai account, not the repo.
