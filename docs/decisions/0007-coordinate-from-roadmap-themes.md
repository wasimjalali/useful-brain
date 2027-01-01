# 0007: Coordinate work from roadmap themes, not the execution tracker

Date: 2026-12-10. Status: proposed, accepted with Wasim's yes on its PR (Lane 4). Asked for in issues #82 and #83 and the backlog. Building a theme as a fleet was changed by [0021](0021-build-loop-then-ship-loop.md). The plans and history it names left the tree before 1.0.0 and stay in git.

## Context

The master plan's §13 said the orchestrator works from `docs/history/useful-brain-execution-tracker.md` and the checked-in execution prompt, with Opus orchestrating Sonnet workers and reviews scaled by size. Both files moved to `docs/history/` with decision 0001, and since then work runs from `theme` issues ordered in the Roadmap issue (#87), lands through fleets and follows `AGENTS.md` §5 and `REVIEW.md`. So §13 pointed agents at a frozen file and named reviewer models that `REVIEW.md` no longer uses.

## Decision

- The Roadmap issue and its `theme` issues replace the execution tracker. A theme's "Done when" list is its acceptance evidence, and a fleet with a plan in `docs/plans/` builds it.
- `AGENTS.md` §5 says how work lands. `REVIEW.md` holds the lanes, the reviewers and their models, the review cap and merging; the master plan names no reviewer models.
- Phase 7B and destructive retirement stay closed until Wasim approves them (#86).

## What follows

- The master plan's §13 says the above and points at those files. Its dated history, such as the 2026-08-26 standing authorization, stays as written.
- The tracker and the execution prompt stay in `docs/history/` as the record of Phases 0 to 7A. Nobody updates them.
