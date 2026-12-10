# 0001: Adopt the agent foundation

Date: 2026-12-10. Status: accepted.

## Context

The repo's agent rules lived in one long `AGENTS.md` plus a `CLAUDE.md`, with phase trackers, prompts and handoffs mixed into `docs/`. Review rules named older models, nothing enforced the commit trailer or clean diffs, and the invariants weren't tied to the tests that hold them.

## Decision

Adopt the `new-repo` foundation, modelled on `Useful-Build/inhouse` but kept small:

- Root guides: `AGENTS.md`, `REVIEW.md`, `VERIFY.md`, `DESIGN.md`, `FEATURE_MAP.md`, `ROADMAP.md`. No `CLAUDE.md`.
- `docs/`: an index, `architecture.md`, `backlog.md`, `decisions/`, `plans/`, `history/` and one feature file per area.
- Invariants as a `rule | enforced by | gap` table naming the enforcing test.
- CI: one roll-up `ci` check plus `pr-gates`, byte budgets on the guides, the feature map check, no Actions cache, pinned actions.
- The master plan stays the architecture source. Finished trackers, reports, prompts and the October redesign records moved to `docs/history/`.

## What follows

Agents read the root guides instead of the old tracker. The approved-package list and architecture summary live in `docs/architecture.md`. Playwright E2E and PR previews are roadmap themes, not yet gates. The ruleset that requires `ci` and `pr-gates` on `main` is committed but applied only after the fleet lands.
