# 0003: The web app is the only product

Date: 2026-12-10. Status: accepted. Decided by Wasim.

## Context

Besides the web app (Next.js on OpenNext, the Brain and Ingestion Workers and the public demo at `/open`), the repo carried a macOS app in `macos/` (a Swift shell that started the local stack and showed it in a webview) and the Phase 0 Pi feasibility spike in `spikes/phase-0-pi-worker/`. The Mac app needed its own build, tests and verification path, and the spike's job was done: its findings are in `docs/history/implementation-reports/phase-0-feasibility.md`.

## Decision

The web app is the only product. `macos/`, `spikes/phase-0-pi-worker/`, `docs/macos-app.md` and `docs/features/macos.md` are removed, along with the scripts, ignore rules and config excludes that only served them. The public demo at `/open` is part of the web app and stays.

## What follows

The guides, the feature map and CI describe and check only the web app. The master plan never planned a native app, so its scope is unchanged; this record is the reference for the removal. A future native or desktop client needs a new decision record. The removed code stays in git history.
