# 0004: shadcn and AI Elements for every component, desktop only, Playwright as the visual proof

Date: 2026-12-10. Status: accepted. Decided by Wasim (issue #98). Point 2 amended by [0027](0027-phones-for-four-areas.md): chat, Library, search and Settings work on phones again.

## Context

Decision 0002 put the UI on `Useful-Build/ui-base`, but most app components still hand-roll their structure, focus, keyboard and ARIA logic (`src/ui/`, `use-modal-layer.ts`, a hand-made combobox, the `ub-*` styles). The chat surfaces map onto Vercel's AI Elements, which ship as shadcn registry source. The app is used at a desk, yet it carries a phone tier (a mobile shell header, a drawer rail, a bottom evidence sheet) that doubles its layout and test work. And a refactor of this size needs proof that the look didn't move, which nothing in CI gave: Vitest in jsdom has no layout.

## Decision

1. **shadcn through ui-base, AI Elements as restyled source.** Every component takes its structure and behaviour from shadcn/ui, through ui-base (new parts go into ui-base first, as v2.1.0), or from AI Elements copied into `src/components/ai-elements/` and restyled like ui-base: the app's `Icon` instead of lucide, `cn` from `@/lib/utils`, tokens only. Vendored files keep a header naming the source, version and Apache-2.0 license. The `ai` package is not installed: its types are replaced by local ones (the app streams from its own Brain Worker), and the parts that need `streamdown`, `use-stick-to-bottom`, `motion`, `shiki`, `nanoid` or the carousel are left out. The app keeps its tokens, layouts and look.
2. **Desktop only, from 1024px.** The app targets desktop browsers. The minimum supported width is 1024px: the narrowest common laptop and tablet-landscape window, where the rail and the 768px workspace column still fit side by side (the 1024 to 1199px tier keeps its slide-over rail and evidence sheet). Phone-only code (the mobile shell header, the rail's drawer mode, the bottom evidence sheet and the under-768px breakpoints) is removed as each area is adopted. The public landing page `/open` stays readable on phones, since it's the public face.
3. **Playwright is the visual proof.** `@playwright/test` and `@axe-core/playwright` (dev only, pinned) run the UI suite in `e2e/`: every screen at 1440px in light and dark against committed Linux baselines, with an axe (WCAG 2.1 AA) check on each, in CI's `e2e` job on the model-free demo stack. Today's axe issues are a known list that may only shrink. A PR that changes the look on purpose regenerates the baselines in CI and commits them, so the image diff shows in review (`docs/ci.md`).

## What follows

The adoption fleet (`fleet/ui-adoption`) moves one area per PR and must keep every baseline; drift is fixed in the wrapper, never by updating a baseline, except the planned Settings and Activity redesign, which needs Wasim's yes on its screenshots. Baselines are made only in the pinned Playwright container. The issue's 390px baselines and phone QA are dropped. `DESIGN.md` names the new ownership as areas land. A return to phone support needs a new record.
