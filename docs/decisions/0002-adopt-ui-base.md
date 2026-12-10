# 0002: Build the UI on ui-base

Date: 2026-12-10. Status: accepted.

## Context

Useful Brain's UI primitives were hand-built in `src/components/ui/`. Other Useful-Build apps share `Useful-Build/ui-base`: Radix primitives, a token check and an update command, so fixes land once.

## Decision

Install `ui-base` and keep Useful Brain's look (left-aligned workspace, visible evidence inspector, graphite palette, system UI type) as app overrides. Base-owned files are never edited; app tokens and wrappers live in app-owned files. The split and the update command are in `DESIGN.md` §3.

## What follows

UI changes follow `DESIGN.md`. `npm run lint:tokens` guards raw colors. A ui-base update is a reviewed PR that runs the update command and checks the app in light and dark. The ui-base regression suite seeds the first Playwright E2E specs (`ROADMAP.md`).
