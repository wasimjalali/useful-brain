# 0027: Phones are back for chat, Library, search and Settings

Date: 2026-12-30. Status: accepted (Wasim, 2026-12-30, #585). Amends point 2 of decision 0004 (desktop only, from 1024px).

## Context

Decision 0004 removed the phone code because the app is used at a desk and a phone tier doubled the layout work. People still open it on a phone. At 390px the docked rail took 248px, so a chat had about 130px and Settings showed a column a few letters wide (#583).

## Decision

1. **Chat, Library, search and Settings work from 390px.** Nothing goes past the screen's edge, in light and dark. One-line names may end in an ellipsis.
2. **Under 768px the rail goes behind one menu button**, in a bar over the page. It's the same rail, in the base Sheet: focus stays in it, and Escape, a tap beside it, Close or going to a page closes it. From 768px the rail is docked, as before.
3. **Settings puts its sections in rows over one column of content** under 768px. Search shows its list without the preview.
4. **New controls are at least 44px for a finger.**
5. **Admin pages stay desktop.** The menu reaches them, and they aren't laid out for a phone.
6. **No second layout.** It's the same components with CSS under one breakpoint. No phone route, bottom bar or swipe gestures.

## What follows

- `e2e/workspace-phone.spec.ts` covers each area once at 390px, with axe in both themes. The visual baselines stay at 1440px only.
- The page doesn't ask for `viewport-fit=cover`, so the browser itself keeps it clear of the notch and the home bar. Asking for it later means adding `env(safe-area-inset-*)` to the bar, the sheet and the composer.
- Dictation stays off on phones (decision 0025).
- A change to one of the four areas is checked at 390px too.
