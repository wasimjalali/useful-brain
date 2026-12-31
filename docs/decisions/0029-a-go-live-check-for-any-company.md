# 0029: A company's own documents go live on checks that know nothing about them

Date: 2026-12-31. Status: accepted (Wasim approved it for loop 6, tracking issue #630, Lane 4). Amends 0010.

## Context

Decision 0010 made every draft answer our 120 Brightwell questions before it may go live. A company that installs Useful Brain has none of those documents, so its recall would be 0 and nothing of theirs could ever be promoted.

Those questions did a second job. Uploads and reader changes are held to the readers an admin chose (`aclParityProbe`), and synced documents to their sync's (`syncedSourceAclCheck`). Documents copied from the live library, and re-indexed ones, were covered only by the questions whose asker may not read the answer. Taking the questions away without a replacement would have left those unchecked.

## Decision

Two checks that fit any documents run on every draft, in every environment, beside reconciliation and the two ACL checks above. So our staging proves them on the real D1 and Vectorize with each upload, before a company meets them.

Where `RUNTIME_ENV` is `production`, which is every company's install, the Brightwell questions don't run. Anywhere else they still do, with the same floor. There is no setting for it, and nothing is guessed from the documents. The verdict is told "not applicable" in so many words: a missing result still fails, as before.

The two checks:

1. **Who may read every chunk** (`wholeDraftAclCheck`), in SQL over the whole draft:
   - Each chunk carries its document's readers, and the `acl_group` that stands for them in the vector index.
   - The predicate search uses, word for word, is asked for an outsider with no department, someone with no grants at all, an admin without read roles, and one principal for each department, role and owner any document names. Each must get exactly the chunks their document's readers allow.
   - A document nobody chose readers for in this draft has the readers it has live.

   One chunk too many is a leak and fails the draft. One too few, or readers that can't be parsed, fails it as a parity error.
2. **Real searches** (`probeDraftSearch`), through the pipeline people use, without the answer model: for up to 10 documents, the changed ones first and restricted ones before public, a search for the title as a made-up reader and as an outsider. A hit the asker may not read is a leak. A document only its owner may read gets the outsider alone, so no real person is ever searched as. If embedding, the index or the reranker is down, the draft fails, even where a person's own search would carry on with keywords. One error is waited out like reconciliation's: the index still returning a document just deleted from the draft, which reconciliation only sees where it can list the whole index.

   **A document its title doesn't bring up is a warning on the draft card, never a failure.** Near-copies win over each other, a scan may not say its title and a tiny library has little to rank. The counts are stored in `draft_checks` (`titles_searched`, `titles_missed`).

**100 check runs a UTC day instead of 10, in production.** The 10 are there because a run asks 120 questions. Without them it makes at most 20 searches, well under a cent, and a company loading its library adds files all day. One draft is checked at a time and takes minutes, so 100 is about a working day without a break, and still ends a loop that never stops by itself. A run that fails because Workers AI is down still counts: at 100 a day it no longer costs anyone their day. Re-reading old PDFs still gets 6 in 10 of the day's runs, so 60 here.

**An outage doesn't cost anyone their draft (#631).** A draft that failed because search couldn't be tested can run its checks again as it is, like one whose index was late. Before, the way on was another change, or uploading everything again.

## Size

Measured on SQLite with 100,000 chunks in the draft beside two more libraries of that size, 5,000 documents and 37 reader rules: 13 statements, 0.9 s in all, the slowest 0.09 s (D1 stops one after 30 s). Chunks are read 10,000 at a time through the generation index and 30 principals at a time, which keeps each statement under D1's 100 bound values.

**Reconciliation needed more calls than a Workflow gets.** Cloudflare gives a Workflow instance [10,000 subrequests](https://developers.cloudflare.com/workflows/reference/limits/) by default, for all its steps together, and `getByIds` takes 20 ids. Every look at the index reads the whole draft back, 1 call per 20 chunks. Staging's index takes 140 to 286 s to catch up, which is 12 to 21 looks, so by the docs a library of about 9,500 to 16,700 chunks would have run out, and one of 6,900 if every look was needed. Ingestion now sets `limits.subrequests` to 200,000: 100,000 chunks, all 29 looks and the copy of the live library take about 155,000. What reconciliation checks is unchanged.

## What it doesn't do

- **It doesn't measure answer quality.** No floor stands between a company and a poor scan. The warning is the only hint, and testing with their own questions is theirs to do.
- **It trusts the readers an admin chose.** It proves they're enforced, not that they're the right ones.
- **The path without the questions runs on no environment of ours** until our own first install. The tests take a new database through it: a first upload, a second and a rollback.
