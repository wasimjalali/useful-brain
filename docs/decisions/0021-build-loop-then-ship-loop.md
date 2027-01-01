# 0021: Build loop, then ship loop

Date: 2026-12-27. Status: proposed, accepted with Wasim's yes on its PR (Lane 4). Changes [0005](0005-deploy-from-ci.md) (where a fleet is QA'd), [0007](0007-coordinate-from-roadmap-themes.md) (a theme is built as a fleet) and [0014](0014-agents-pick-their-models.md) (who reviews).

## Context

A fleet merged its PRs into one `fleet/<topic>` branch and offered Wasim one big PR, so his only choice was all or nothing. He wants to read the PRs when he has time and pick which ones merge.

## Decision

- **Separate PRs into `main` that each work alone.** No fleet or integration branches and no cap on PRs. Work that can't be split is one bigger PR.
- **`build-loop` opens them and merges nothing. `ship-loop` merges the ones Wasim picks,** then runs one release review and one live QA.
- **Reviewers by lane, all at medium effort:** none for Lane 1, one Opus for Lane 2, one Opus and one Sonnet for Lane 3 and 4. A fresh context is enough, so the reviewer may be the same model as the builder.
- **Two rounds, then one Fable round at high effort,** then an Opus check of its fix. What's still open goes back to draft and to Wasim.
- **New property tests and eval results are no longer Lane 3 by themselves.** The code they test still is.
- **Production, for the ship loop, is staging.** It's the full app on real models, and no real company data exists before Phase 7B. Live QA runs there once per ship loop, or once for a user-facing PR merged alone.

## What follows

- A merge to `main` already deploys staging and the demo (0020), so there's no separate release step. The release review therefore runs after the last merge and before live QA, and a bad merge is rolled back or reverted.
- `deploy.yml`, `ops.yml`, `ci.yml`, `pr-gates.yml`, `scripts/deploy-preflight.mjs` and the `preview` Wrangler environment still know `fleet/**` branches. Preview deploys are off, so nothing runs from them. Removing that is a separate change. (Done on 2027-01-01, #630.)
