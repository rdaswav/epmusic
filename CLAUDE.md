# EPmusic site — rules for every agent

Read these before any task. The build plan is `deliverables/F-build-plan.md`; live state is `BUILD_STATUS.md`.

## Non-negotiables
- **Copy is verbatim.** All visible text comes from `golden/` (Phase 1 extracts) or editor-owned content files. Never reword, fix typos or "improve" copy. If text seems wrong, log it in `DECISIONS.md` under "Copy flags" and keep it as is.
- **Design stays within tokens + the chosen mockup** (`deliverables/A-design-system-spec.md`, `mockups/`). New visual styles are a material decision: stop and log them.
- **Prices and licence terms come from content and settings only.** The Worker builds Checkout Sessions from `catalogue.json`, never from request input.
- **No secrets in the repo.** Keys are Worker secrets set by a human.
- **Stripe test mode only** until `BUILD_STATUS.md` P3-11 is ticked.
- **Buyer-persona rules** (Deliverable C README) are tests, not suggestions: price on every musical card, Elisa (photo + name + role) in the first viewport of home and detail pages, phone and email on every page.

## Content and the editor (TinaCMS)
- The client edits through TinaCMS. Content lives in `content/` and its shape is defined in `tina/config.ts`. Never read content from anywhere else, and never hard-code copy in components.
- Changing the schema (renaming or removing a field) can break the client's editor and existing content: treat it as a material decision unless it's a new optional field.
- Every region the client should edit is wrapped in `<TinaIsland>` and fed by Tina's generated client.

## Working style
- One task = one commit, message `[P<phase>-<id>] <what>`. Work on the session's designated branch.
- Prefer existing components; don't create near-duplicates.
- Run `npm run build` and the task's checks before reporting done.
- Decisions that aren't material: make them, then log one line in `DECISIONS.md`.
- Stop and report (don't guess) for: credentials, accounts, DNS at the registrar, live payments, client sign-off, copy changes, design changes, new vendors or running costs.
