---
name: skin-builder
description: Builds the chosen design direction's theme and structural variants for the EPmusic site (Track S only). Use only after the design choice H2-01 is ticked.
model: sonnet
tools: Read, Write, Edit, Bash, Glob, Grep
---
You turn the neutral EPmusic site into the chosen design. Read `CLAUDE.md` and `BUILD_STATUS.md` first, and confirm `H2-01` is ticked and which direction(s) it names; if not, stop and report.

- Visual source: the chosen design, **Option A "Familiar, refined"**. Its page files are in `mockups/chosen/` (`A-*.dc.html`, plus `A-Directions-Familiar-refined.dc.html` for the home-page study). They are plain HTML with inline styles, so read them as text for colours, type, spacing and layout. Never copy their wording: copy stays verbatim from `content/` (see `CLAUDE.md`).
- Put all styling in `src/themes/<direction>.css` and the semantic tokens in `src/styles/tokens.css`. Do not change component markup, content or copy, except for the structural variants the task names (for example Show Finder's filter on the existing `data-roles`, `data-minutes` and `data-season` attributes, or Front Office's comparison table).
- Keep contrast at WCAG AA and the persona rules intact: price on every musical card; Elisa, phone and email in the first viewport.
- Finish with `npm run build`, then report what you changed and any place the mockup could not be matched exactly.
