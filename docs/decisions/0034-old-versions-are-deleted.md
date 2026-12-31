# 0034: Old versions of the library are deleted by themselves

Date: 2026-12-31. Status: accepted with build loop 6 (tracking issue #630, Lane 4).

## Context

Every publish copies the whole library into a new generation and archives the one before. Nothing ever deleted those: about 148 MB for each publish of 5,000 three-page documents. D1 stops at 10 GB, Cloudflare can't raise that, and the app had no way back from it.

## Decision

**What stays.** The live version and the 10 that were live last, so an admin can roll back. A version's line in the history stays too, with when it was live, how many documents it had and who promoted it. It says it can't be rolled back to any more, instead of offering a button.

**What goes.** Older versions, and drafts that failed and closed: their text, passages, catalog rows, search entries and words in the full-text index. Brain's 5-minute job does it, oldest first. Discarded drafts already went, and now share the same code.

**When.** Not before a version was replaced, or a failed draft closed, for 30 minutes. That's three times the longest a workflow step can run, so nothing can still be reading or writing it. Never the live version, the base of an open draft or a version a conflict check is reading.

**How it stays safe.**

- A version is marked before its first row goes (`corpus_generations.emptying_since`), in one transaction whose every statement checks the conditions above again. A run that another one overtook changes nothing. A marked version is never whole again. Rolling back to it is refused in the same transaction that would do it, and by a `CHECK` on the column, so an older release of the app can't do it either.
- Every page of deletes repeats its condition in its own transaction. Any step can stop anywhere and run again. One version that fails is logged and left for the next run, and the others go on.
- **D1 first, then Vectorize.** D1 is what counts, and the index can be rebuilt from it. A passage's index id moves to `discarded_vectors` in the transaction that deletes the passage, and leaves it only once Vectorize took the delete. So no entry is ever unknown to D1, which is what blocks a re-index (#628). The other way round, a stop halfway would leave a version that looks whole and finds nothing. An entry that's still there can't leak: every search filters on the live version's namespace and then reads D1.
- Index deletes wait while a draft's checks run, since those list the whole index and Vectorize applies deletes a little later.

**Full-text index.** SQLite's FTS5 only marks deleted words until its parts are merged. In a test with 3 versions kept, the index grew to 7 times their size. So the last step merges it, about 4 MB at a time.

**Files.** A file in R2 goes once no version left uses it and the draft that brought it closed at least 30 minutes ago, for the same reason as above. A short margin is enough: a version that can be rolled back to keeps its files. A synced file is stored under its content and a sync may meet it again, so those wait while a sync runs.

**Old chats.** Quotes are stored with the chat. Whether someone may see one is read from the catalog row of the version it came from, so the rows that chats cite stay: title, headings, dates and readers, no text. A document whose passages disagreed on who may read it stays closed. Opening the source opens today's version, or says it's gone.

**Admin changes.** A deleted document is named from the newest version that still has it. Once none does, the logged deletion names it: from now on that row stores the title and readers the live version had, and only an admin those readers let in sees the name. A private document's title isn't stored.

**Ids stop growing.** A copied document's version id got 9 characters longer with every publish, in every passage. It's now made from the document and the version.

## Measured

On workerd's D1, `size_after` drops when rows are deleted, so it leaves out free pages and the space is used again. Cloudflare's docs don't say this for D1. The 8 GB alarm reads that number, so it still means what's in use, and it goes off again once there's room. With 25 publishes in a row the size stopped growing once 11 versions were there.

Marking the oldest of 11 old versions, with 20,000 documents of 5 passages each, takes 1.6 seconds from a cold disk (local SQLite, a 5 GB database). It reads that version's passages once. Looking them up by document read them in every version and took 39 seconds, and D1 stops a transaction at 30.

## What follows

- **About 12 copies of the library exist at most**: live, 10 kept and a draft. By the figure above, 5,000 three-page documents take about 1.8 GB, and about 20,000 reach the alarm. A larger library needs fewer versions kept, or another way to store them.
- **A deleted document is gone after 10 more publishes**, its file too. There's still no button that wipes it at once (#650).
- **What's known about old versions gets thinner.** For a version that's gone: whether a source changed since is judged from the quoted passage alone, a file from it isn't offered as the fix of an open question any more, and a GitHub sync's last change no longer lists what it removed.
- **After a corpus restore** the live version may be one whose search entries or files are gone since. The [restore runbook](../runbooks/restore.md#the-search-index) says when to re-index.
- A catalog row kept for a chat stays when that chat is deleted later. It holds the document's title and headings.
