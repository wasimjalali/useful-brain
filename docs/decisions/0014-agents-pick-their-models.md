# 0014: The agent picks its workers and reviewers, within limits

Date: 2026-12-21. Status: proposed, accepted with Wasim's yes on its PR (Lane 4).

## Context

`REVIEW.md` fixed which model reviews which builder's work, at which effort. Every model launch made the table stale, and one line ("no model approves its own Lane 3 or 4 work") contradicted it. Wasim asked to let the agent choose.

## Decision

- The agent that owns the work builds it or starts workers, and picks each worker's and reviewer's model and effort. Defaults live in the global setup (`~/.agents/docs/models/current.md`).
- The limits in `REVIEW.md` §2 hold: a fresh context, Opus or stronger for every Lane 2 review and one of the two Lane 3 or 4 reviews, and two different models for Lane 3 and 4.
- A fleet's two reviews ask different questions: one hunts bugs, one checks that every issue is solved.
- The decider is the strongest model that hasn't reviewed the PR. It no longer reviews milestone plans before Wasim does.
- The stuck rule counts fix attempts, not re-runs.

## What follows

- Lanes, the 3-round cap and Wasim's approvals don't change. A Sonnet-built Lane 3 PR with only Claude models available now gets two reviews instead of one.
- A model launch changes no line here.
- The automatic staging deploy after a merge isn't a Lane 4 step (decision 0005 already approved it); a deploy started by hand still is.
