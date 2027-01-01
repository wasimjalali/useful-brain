# DESIGN.md - Useful Brain

## 1. The design bar

Every screen must be effortless to use without instructions (one clear primary action, minimal steps, must-haves only) and finished to a high craft. Fewer elements, each one sharp; fewer words, never sloppy. Design real interactive states (default, hover, focus, active, disabled, loading, empty, error) with realistic Brightwell content, full keyboard navigation, visible focus rings, reduced-motion support, and no clipped text or sideways scroll from 1024px up. Chat, Library, search, Settings and `/open` also work on a phone, from 390px, with new controls at least 44px (decision 0027). Admin pages are desktop only.

Trust is the product: the evidence behind an answer is always one step away, refusals are honest and plain, and an action shows exactly what will happen before anyone approves it.

## 2. The Useful Brain look

Keep it. It's applied as app overrides on top of `ui-base`, never by editing base files.

- Layout: a left rail (under 768px a sheet behind the menu button) and a left-aligned workspace on a white stage over a soft grey canvas. The evidence inspector stays visible beside an answer (a sheet below 1200px), with graphite highlights on cited spans.
- Palette: neutral graphite. Ink is near-black, the accent is ink (no brand hue), and color is kept for status (success, warning, danger) and health dots.
- Type: the system UI stack (SF Pro on the Mac) for text, Geist Mono for ids, scores and code. The logo is Two pages: an open book seen from above, which is also two hemispheres, in ink only, with the workspace name set in Newsreader Medium (the brand's one serif, `--app-font-brand`, wordmark only). The mark and the lockup live in `src/components/useful-brain-logo.tsx`; the icon files are `src/app/icon.svg`, `src/app/favicon.ico` and `public/brand/`.
- A connected product's logo (`src/components/connector-logo.tsx`) is the one exception to ink: its maker's current official file, unchanged, on a neutral tile beside its name.
- Never add decorative gradients, neon glow, glassmorphism or emoji icons.

## 3. Tokens and ownership (`Useful-Build/ui-base`)

**Base-owned (never edit; the update command overwrites them):** `src/app/ui-base.css`, `src/components/ui/*.tsx` except `icon.tsx`, `src/components/ui/icon-names.ts`, `src/lib/utils.ts`, `scripts/check-tokens.mjs` and `DESIGN_SYSTEM.md`.

**App-owned:**

- `src/app/globals.css`: brand overrides in `:root` and `.dark`, and app tokens named `--app-*`.
- `src/components/ui/icon.tsx`: the icon set the app uses.
- `src/lib/merge-config.ts`: custom classes registered for class merging.
- `scripts/check-tokens.allow.json`: token-check exceptions, each with a reason.
- `src/components/ai-elements/`: AI Elements parts copied in as source and restyled like ui-base (decision 0004). Each file's header names its upstream version and what changed; the Apache-2.0 notice is the `LICENSE` beside them.
- `src/components/shell/rail-parts.tsx`: the few base Sidebar parts the shell draws, copied so its first load leaves the rest out. `rail-parts.test.tsx` compares them with the base: after a base update that fails it, copy the change over.
- `src/ui/`: app components and thin wrappers around base components. A wrapper keeps its app API and adds only app classes over the base part; the shared edge and focus-ring shadows are `--shadow-*` app tokens in `globals.css`.

Update the base: `npx shadcn@4.23.0 add Useful-Build/ui-base/update-next -y --overwrite`, then review the diff. Token check: `npm run lint:tokens`. Decision: [0002](docs/decisions/0002-adopt-ui-base.md).

## 4. Hard UI rules

- Tokens only: no hex, `rgb()`, named colors or raw Tailwind palette classes outside token files.
- No arbitrary Tailwind values or static inline styles in `.tsx` (only data-computed styles pass).
- Use Radix primitives (through `ui-base`) for dialogs, menus, popovers, sheets, selects, tooltips and accordions. Never use native `title` tooltips.
- Product terms (member, admin, sources, generation) come from `src/lib/useful-brain-config.ts` and `src/lib/labels.ts`, never typed inline.

## 5. Dark mode

Dark is decided per token, never inverted. Every `:root` override has an explicit `.dark` counterpart with clear surface elevation and at least 4.5:1 text contrast. The theme setting (light, dark or system) is applied before first paint.

## 6. UI copy and house voice

- Short, plain, declarative sentences with contractions (`it's`, `don't`, `you're`).
- Sentence case for headings, buttons, labels, nav items and dialog titles.
- Buttons are verb plus object ("Promote draft", never "Submit" or "Click here").
- No em or en dashes, no exclamation marks, no emoji, no Oxford comma ("X, Y and Z"), and no AI hype words (`seamless`, `supercharge`, `unleash`, `effortless`, `elevate`).
- Never add helper text that restates a heading or label.
- A refusal says what's missing and what the person can do next. Never blame the person.
