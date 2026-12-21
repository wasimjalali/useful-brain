# 0014: A hit that stops inside a table brings the rest of the table

Date: 2026-12-21. Status: built (#209). Lane 4: changes a master plan contract and the retrieval profile.

## Context

Chunks hold about 300 tokens, so a long table is cut across two or more. Search ranks chunks one by one, and the later part often ranks low: it opens on bare rows, with no title or header to match the question. The model then saw the first half of the office closure calendar, cited it correctly and listed half the days. Every check passed, because every row it wrote was true. Nothing told the reader that rows were missing.

In the Brightwell corpus (988 chunks) six neighbouring chunk pairs cut a table: the closure calendar, the engineering error code index, an incident timeline, the disaster recovery runbook index, the HR onboarding guide and the support portal's import steps.

## Decision

- **After ranking, a hit that stops inside a table brings the next chunk** when that chunk is right after it in the same document and section and opens on rows without a header of its own. This repeats while the table keeps running, up to **four added chunks a search** (`tableContinuation: 4` in `REAL_STACK_FINGERPRINT`, `tc4` in the recorded profile id).
- **Each added chunk passes the same ACL filter as every candidate.** The first one the asker may not read ends the run, and nothing about it reaches the hits or the trace.
- **Added chunks come after the ranked hits.** Ranks, scores and `[n]` labels of the ranked hits don't move. An added chunk wasn't ranked, so it carries the score of the hit it continues and has no rerank score in the trace.
- It costs one D1 read, and only when a hit stops inside a table.

This isn't parent expansion, which stays off: no text is added around a hit unless a table is cut.

## What it doesn't do

- **It only looks forward.** A search that finds only a later part of a table doesn't bring the earlier rows. The answer keeps that part's rows without a borrowed header (`docs/backlog.md`).
- A table that needs more than four further chunks still stops there.

## What follows

It changes what the model reads, so the Brightwell battery of #260 runs with it on in every arm and compares with the 2026-12-19 baseline.
