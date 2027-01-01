# 0001: Adopt the agent foundation

Date: 2026-12-10. Status: accepted. The plans and history it names left the tree before 1.0.0 and stay in git.

## Context

The repo's agent rules lived in one long `AGENTS.md` plus a `CLAUDE.md`, with phase trackers, prompts and handoffs mixed into `docs/`. Review rules named older models, nothing enforced the commit trailer or clean diffs, and the invariants weren't tied to the tests that hold them.

## Decision

Adopt the `new-repo` foundation, modelled on `Useful-Build/inhouse` but kept small:

- Root guides: `AGENTS.md`, `REVIEW.md`, `VERIFY.md`, `DESIGN.md`, `FEATURE_MAP.md`. No `CLAUDE.md` and no `ROADMAP.md`: the roadmap is `theme` issues on GitHub, ordered in the pinned Roadmap issue (#87).
- `docs/`: an index, `architecture.md`, `backlog.md`, `decisions/`, `plans/`, `history/` and one feature file per area.
- Invariants as a `rule | enforced by | gap` table naming the enforcing test.
- CI: one roll-up `ci` check plus `pr-gates`, byte budgets on the guides, the feature map check, no Actions cache, pinned actions.
- The master plan stays the architecture source. Finished trackers, reports, prompts and the October redesign records moved to `docs/history/`. Dead root files went: the old Nura screenshots (`Nura-rag-demo/`), unused create-next-app SVGs in `public/` and the Burooj clone script.

## What follows

Agents read the root guides instead of the old tracker. The approved-package list and architecture summary live in `docs/architecture.md`. Playwright E2E and PR previews are `theme` issues (#82, #83), not yet gates. The ruleset that requires `ci` and `pr-gates` on `main` is committed but applied only after the fleet lands.
