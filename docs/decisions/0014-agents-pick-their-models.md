# 0014: The agent picks its workers and reviewers, within limits

Date: 2026-12-21. Status: accepted (Wasim, Lane 4). Its reviewer limits, fleet reviews and Fable's effort were changed by [0021](0021-build-loop-then-ship-loop.md).

## Context

`REVIEW.md` fixed which model reviews which builder's work, at which effort. Every model launch made the table stale, and one line ("no model approves its own Lane 3 or 4 work") contradicted it. Wasim asked to let the agent choose.

## Decision

- The agent that owns the work builds it or starts workers, and picks each worker's and reviewer's model and effort. Defaults live in the global setup (`~/.agents/docs/models/current.md`).
- The limits in `REVIEW.md` §2 hold: a fresh context; Opus, Sonnet or Neon as reviewers (another model only as a stand-in for the second seat, never Carbon or Fable); a different model from the builder for Lane 2; two different models for Lane 3 and 4, neither the builder's, from two providers if possible (if several models built it, each part needs a reviewer whose model didn't write it); medium effort for most reviews, high for a tough one.
- A fleet's two reviews ask different questions: one hunts bugs, one checks that every issue is solved.
- Fable is the last resort, for what no other model could solve: one round at xhigh to investigate and fix, then a fresh Opus reviews the fix. It no longer reviews milestone plans.
- The stuck rule counts fix attempts, not re-runs, and tries a different model before Fable.
- New open fixes and deferred findings are `backlog` issues, not lines in `docs/backlog.md`.

## What follows

- Lanes, the 3-round cap and Wasim's approvals don't change. If two reviewers other than the builder's model can't be found, the PR waits and Wasim is told.
- A new version changes no line here. A new model family does.
- The automatic staging deploy after a merge isn't a Lane 4 step (decision 0005 already approved it); a deploy started by hand still is.
