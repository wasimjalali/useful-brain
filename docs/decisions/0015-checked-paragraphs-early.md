# 0015: A paragraph shows as soon as it's checked, and is never taken back

Date: 2026-12-21. Status: built and off (#260), behind Brain's `EARLY_PARAGRAPHS` (`off` or `on`, `off` when unset). Lane 4: adds a step to the turn event channel of decision 0013.

## Context

An answer showed only when it was whole: the model's reply came back in one piece, then the citation checks, repairs and coverage ran, then the client drew it. The asker watched a status line for all of that, though the first paragraph was often written and provably fine long before the end.

The contract doesn't move: no unverified text reaches the client. So streaming the model's words is out. What can go early is a paragraph that already passes every check the finished answer must pass, and only when nothing later in the turn can change it.

## Decision

- **Brain reads the model's text as a stream, and the client never sees it.** `withStreamedChat` puts the stream back together, so token counts, health events and the stored turn are the same as before. A stream that ends early is an error, not a short answer.
- **A paragraph is released while the model writes** once a blank line follows it and the whole draft so far passes `enforceBrainGrounding` unchanged and converts to the paragraphs the finished answer would store. It travels as a `paragraph` step (index, text, citations) on the asker's own turn channel, at most 24 a turn and 4,000 characters each.
- **Nothing is released early when something later could contradict it:** before there's evidence, after a failed search, after a search the cap blocked, once the draft holds a table or reads as a refusal, or once the turn was stopped. A finished draft beside a proposed action releases nothing more either, since a proposal that can't be recorded fails the turn.
- **After a release the run makes no more searches.** Search calls in that message, and any later one, are dropped: a later search could fail the turn or change a citation. A ticket call stays.
- **The finished answer starts with what was shown.** Repair, completion, salvage and coverage only work on what comes after it. `assertKept` compares text and citations before the turn completes and fails the turn if they differ. Anything that throws while a draft is watched (a check, the send, the model's stream) fails the turn too, at once.
- **When the draft passes its checks and only coverage is left,** every paragraph is released at once. Coverage only adds paragraphs after them. If it may run, release stops at the first table, which an added row could join.
- **View as never releases early:** its answer waits for the audit row. The demo never does, and `on` with the Vertex gateway is refused at startup.

## What the asker sees when a turn fails after a release

The paragraphs stay, above the line that says the answer didn't finish, with Retry. They were checked and they're still true. They aren't stored: after a reload only the failed turn is there. Stop works the same way.

## What it costs

A turn that has shown a paragraph can't search again, even when the model asked to in the same message. The rule for turning it on: the Brightwell battery, two runs each way, shows an average pass count within run-to-run noise and 0 forbidden-document leaks.

Measured on 2026-12-21 ([write-up](../../evals/system-evals/2026-12-21-early-paragraphs.md)), it didn't pass: 117 and 117 of 120 with it off, 115 and 115 with it on, 0 leaks. The first paragraph came 0.30 s before the full answer at the median. The setting stays `off`.
