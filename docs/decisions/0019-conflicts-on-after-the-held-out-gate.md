# 0019: Conflict detection is on for admins

**Status:** accepted, 2026-12-23. Replaces the "ships off" line in the master plan's answer contract for the admin screen. Answers in chat still don't detect or mention conflicts.

## Context

The master plan kept conflict detection off because the detector it knew scored 0% precision, until a named eval set clears an approved floor. Wasim approved 80% precision on a held-out set.

## Decision

The two-stage detector `conflicts-v3` (`src/lib/conflicts/`) runs in the product. It scored **96.8% precision (30 of 31 flags) and 100% recall (30 of 30)** on a held-out set it had never seen, in one run, with the configuration frozen before it.

- **Stage 1** pairs each passage with its nearest ones in other documents and asks the model which pairs may clash.
- **Stage 2** reads each clash with its surrounding text and needs two agreeing verdicts, the second with the sides swapped. The host rejects quotes that aren't in the text.
- It only warns. It never blocks Promote, never changes a document and never reaches a chat answer.
- A scan compares only passages the admin who runs it can read. What it found is checked again against each admin's own rights before it's shown.

## Why believe it, and how far

- The held-out set (45 documents, 30 conflicts, 60 clear pairs) was written by a model that never saw the detector, then audited by another that agreed with all 90 labels. The builder never opened it.
- One set of 31 flags is a small sample: the exact 95% interval starts at 83%.
- Written test documents are cleaner than real ones. On the Brightwell library, where nobody planted a conflict, 9 flags covered 8 clashes: 4 real, 3 debatable, 1 wrong, by one reader. So the screen calls them possible disagreements, and "Not a conflict" is one click and remembered until a passage changes.

## Changing it

A new prompt, model or setting is a new version. It needs a tuning run and a fresh held-out set, because this one has now been used.
