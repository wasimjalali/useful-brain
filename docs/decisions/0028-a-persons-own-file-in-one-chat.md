# 0028: A person's own file in one chat

Date: 2026-12-30. Status: accepted (Wasim approved it for loop 5, tracking issue #585, Lane 4). Part of #578. This record covers the whole feature. Its first PR reads and stores the file and is switched off; answering, the composer and the admin's switch come later.

## Context

People want to ask about a file they have in hand: a supplier's contract against our policy, an error in a screenshot. That file isn't company knowledge. Nobody else may see it, and an answer must never pass it off as something the company says.

## Decision

- **One file per chat, as text only.** Brain streams the bytes to Ingestion, which reads them in memory and gives back text. The file itself is never stored, so it can't be opened again.
- **The text lives in operations D1 (`chat_files`), next to the chat.** Never in the corpus, Vectorize, R2, a log, Activity or To fix. The file's name is treated the same way: it travels in request bodies only, because addresses and headers end up in request logs.
- **Only the person who added it can see or remove it.** The owner comes from the session. For an admin, View as, another person or a connected app, its id answers like one that doesn't exist.
- **It's deleted with its chat, when its owner removes it, or 24 hours after it was added,** whichever comes first. The 24 hours count from adding the file, not from the last question, so a long chat can outlive its file. At 24 hours it's out of reach, and Brain's 5-minute clean-up deletes the row.
- **Limits:** PDF, Word (DOCX), PNG, JPEG and WebP; 10 MB; 100,000 characters; 5 scanned pages; 60 seconds to arrive and 60 to be read; 20 files a person a UTC day, one at a time. Every add counts, also one that fails or is removed, since reading is what costs.
- **No verdicts.** An answer will show the file's words and the company's words side by side, each marked as what it is. The person compares. That serves "what does this error mean" well and "does this contract match our policy" only half.
- **Off until its own eval passes.** The switch is the `chat-files` row in `connector_states`, seeded off, and Brain refuses to turn it on until the admin's switch ships. Off, every route answers as an unknown address. The public demo has no reader, so it's always off there.

## How it holds

- **What the file says is untrusted.** It's bounded, never sent back by a route, and will reach the model as data. A turn with a file will offer no tool that writes.
- **D1 decides every race.** Making room and counting the day are one transaction. A file is taken for reading once. The text is stored only if the row is still there and the switch still on, so a chat deleted halfway leaves nothing.
- **Hostile files meet the limits uploads already have,** and tighter ones for scanned pages, text and memory. Ingestion holds one chat file at a time per Worker instance, because several at once, beside an upload, would run it out of memory. The next waits up to 20 seconds and is then told to try again.
- **No new binding.** Brain reaches the reader through the private Ingestion entrypoint it already has (`DRIVE_ACCESS`). The name no longer says all it does. Renaming it changes the Workers' configuration, so that's a separate choice.

## What follows

- **File quotes must be stored apart from `evidence_snapshots`,** in a table of their own. A Brain rolled back to before files would show anything in `evidence_snapshots` as company evidence. The same goes for Activity, To fix and the source-changed check, which read that table.
- **After it's turned on, a rollback to before this record stops the clean-up.** The rollback runbook says what to do.
- **D1's own backups keep deleted rows for up to 30 days** ([Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)). Only a restore of the whole database could bring one back, and the clean-up then deletes it again once its 24 hours are over. The admin's switch and the composer should not promise more than this.
- **A 12 megapixel photo inside a PDF is refused** with its reason: a page may take 53 MB, half of what an upload's may. An A4 page scanned at 300 dpi usually fits (49.8 MB), but not one saved at full colour resolution (74.7 MB). The same photo added as a JPEG is read.
- **A file added before a chat's first question has no chat yet.** The PR that answers ties it to its chat, in the transaction that saves the question.
