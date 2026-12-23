# 0018: A draft keeps taking changes after its checks

Date: 2026-12-23. Status: built (#341, #337). Lane 4: changes the master plan's generation state machine.

## Context

There is one open draft at a time. Until now it took no more changes once its checks started, so an admin with three fixes had to add all of them within a few minutes, or promote, then wait for a second full draft. The "To fix" screen makes small fixes the normal case, so they have to add up in one draft.

An upload also took about 460 seconds to be ready on staging. The time went to copying the live documents page by page (72 s), waiting in 30 s steps, waits between index checks longer than the index needed, and asking the 120 guard questions in one line (210 s).

## Decision

- **An upload draft takes changes until it's promoted or discarded.** A change that lands in `reconciling` or `ready` moves the generation back to `indexing`, deletes its `draft_checks` row and clears the finalize claim, in the same D1 batch that records the change. A refused change does none of it.
- **Only the run that holds the finalize claim can record a verdict or mark the draft ready.** A check run the change interrupted finishes with nothing written. Promote still needs `ready`, a passed check, reconciliation and 0 leaks, so nothing goes live on an old result. The same goes for its reconciliation audit and its place in the daily limit.
- **Every reopening runs the whole check again** over everything in the draft, not only what changed.
- **Promote and discard name the revision the admin saw**: how many batches, admin changes and syncs the draft held. The write itself checks it, so a draft that reopened and passed again under an old confirmation is refused, not published.
- A re-index draft still takes no changes.
- **A corrected file can replace one document** (`upload_batches.replaces_document`): it keeps the document's id, title, readers, dates, department and place, whatever the file is called.
- **Faster, with the same checks:** base pages copy six at a time, the six batches of guard questions run side by side, and the waits start at 3 to 5 seconds. The 20 minute bound on waiting for the index stays.

## What it doesn't do

- The daily limit on check runs counts drafts, not reopenings. Each reopening needs an admin's change, and one run costs about 120 embeddings and rerankings.
