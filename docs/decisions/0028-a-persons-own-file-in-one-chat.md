# 0028: A person's own file in one chat

Date: 2026-12-30. Status: accepted (Wasim approved it for loop 5, tracking issue #585, Lane 4). Part of #578. This record covers the whole feature. Its first PR (#603) reads and stores the file and is switched off. The second answers with it, still switched off (see "How a question is answered", 2026-12-31). The third adds the composer's side and the admin's switch (see "How it's added", 2026-12-31). The switch stays off until the attach eval passes.

## Context

People want to ask about a file they have in hand: a supplier's contract against our policy, an error in a screenshot. That file isn't company knowledge. Nobody else may see it, and an answer must never pass it off as something the company says.

## Decision

- **One file per chat, as text only.** Brain streams the bytes to Ingestion, which reads them in memory and gives back text. The file itself is never stored, so it can't be opened again.
- **The text lives in operations D1 (`chat_files`), next to the chat.** Never in the corpus, Vectorize, R2, a log, Activity or To fix. The file's name is treated the same way: it travels in request bodies only, because addresses and headers end up in request logs.
- **Only the person who added it can see or remove it.** The owner comes from the session. For an admin, View as, another person or a connected app, its id answers like one that doesn't exist.
- **It's deleted with its chat, when its owner removes it, or 24 hours after it was added,** whichever comes first. The 24 hours count from adding the file, not from the last question, so a long chat can outlive its file. At 24 hours it's out of reach, and Brain's 5-minute clean-up deletes the row.
- **Limits:** PDF, Word (DOCX), PNG, JPEG and WebP; 10 MB; 100,000 characters; 5 scanned pages; 60 seconds to arrive and 60 to be read; 20 files a person a UTC day, one at a time. Every file that's sent to be read counts, also one that fails or is removed. One that's turned away unread because others were first doesn't, for the first 20 times a day: after that it counts too, or sending it over and over would be a free way to keep the reader busy.
- **A scan is read whole or refused.** A PDF page with under 200 characters is read from its picture as well, and counts as one of the 5. If its picture can't be read, the file fails, so a contract is never kept as its page numbers and stamps alone.
- **A file that couldn't be read leaves its name and the reason,** for its owner, as long as the text would have stayed. A new file in that chat takes its place.
- **No verdicts.** An answer will show the file's words and the company's words side by side, each marked as what it is. The person compares. That serves "what does this error mean" well and "does this contract match our policy" only half.
- **Off until its own eval passes.** The switch is the `chat-files` row in `connector_states`, seeded off. An admin turns it on or off in Settings, and Brain refuses to turn it on only where nothing can read a file. Off, every route answers as an unknown address. The public demo has no reader, so it's always off there.

## How a question is answered

Two separate steps, so that the file and the company's documents never meet in one answer:

1. **The file's side.** One model call reads the whole text as one JSON string and picks up to 6 quotes for the question. When the question only points at something in the file ("does it need a sign-off?"), those are the facts about it that an answer depends on. It has no tools and sees no company document. Code then finds each quote in the stored text and shows the file's own whole sentence, list item or table row, up to 1,200 characters. A quote is always one unbroken stretch of the file, so "…" stands only at its start or its end: a jump from a line to an item further down could pick the wrong line and turn the meaning around. A sentence that's too long is cut around the quoted words. A list item or table row starts at the line that leads into it ("must not:" above "(b) share data"), with everything between them. When that doesn't fit, it starts after "…" at the nearest line that leads in, or stands alone after "…", since other clauses above it would bury the one the person asked about. The same goes for what follows a line with a colon in one paragraph, and for the paragraphs under it as long as none has several sentences on a line: that's how a list without markers looks. A paragraph takes a lead-in from at most 400 characters up, or a letter's "Dear Ms. Jones:" would come with every sentence below it. Quotes that touch are joined when both fit. A quote that isn't there is dropped, and so is one that stands in over 200 places or could mean two that say different things. One that is a whole sentence or line wins over the same words inside another. A single word shows its line when it stands in the file once.

   What leads into a list is the text right above it, until a heading or another line with a colon. That's a rule of thumb, so **a sentence can still be shown without something above it that changes its meaning, and without "…"**: a paragraph under a list, or under a line with a colon once one between them has several sentences on a line, a heading or an earlier sentence that says "this isn't covered" without a colon, a title above the line right above a list, a file that starts in the middle of a list, and a sentence cut after an abbreviation of five letters or more, or one in small letters. The person has the file and can look.
2. **The company's side.** The ordinary run, with the ordinary checks. It reads the file's quotes only to word its searches. When one finds nothing on its topic, it searches once more in other words. The quotes aren't evidence and have no label, so nothing can cite them, and copying one under a company label fails the check on quotes.

What follows from that:

- **Without a file nothing changes:** the prompt, the tools, the version and the stored rows are the same. With one, the prompt gets a rule of its own at its end, and its version ends in `+file.v2`.
- **A turn with a file offers one tool, the search.** No ticket can be opened in it.
- **Each side says when it has nothing.** If only the file has it, the company's side is a refusal like any other, under the file's words: the closest documents, Request this document, a row in To fix, and "no evidence" in Overview and Activity (#624). When the question was about one picked document, it says so of that document alone, the page names it, and Edit question can ask every document with the same file. If neither has it, the answer is the ordinary refusal. If the file can't be read by the model, the question fails and can be tried again. It never says then that the file has nothing.
- **No sum uses a figure from the file.** The proof rule for sums (decision 0024) checks company evidence, and stretching it over both would mix the two sides. The company's own sums still work.
- **No repair or coverage pass, and no paragraph shown early,** in a turn with a file. They would need rules of their own for a first version.
- **The page names the file with every question** (`chatFileId`). A retry or a repeat uses the file the question had. A file that's gone, isn't ready or isn't theirs answers `FILE_GONE`, in the same words each time, and nothing is stored. When the file goes, or files are turned off, just after the question was saved, the question stays as a failed one with that code, so a reload says the same.
- **File quotes have their own table, `chat_file_quotes`.** The question keeps only the file's id, which says that a file was used.
- **When the file goes, its quotes go.** They are the file's text, and that text is deleted after 24 hours. The question and the company's side of the answer stay, with a line saying that a file was used and is deleted. If only the file had the answer, that line and "no company document" are what's left.
- **The file's side follows its own rule, never the one for company sources.** A company source that the person can't read any more, or whose access couldn't be checked, is hidden on its own. The file's quotes stay until the file goes.
- **The next question gets the earlier questions, never the file's earlier quotes.** The file is read again.
- **Activity shows only that a file was used. To fix lists the ones the company's documents didn't answer,** whether the file had something or not, by the person's question alone: the admin can still add what's missing (changed by #624; they were left out at first). Only an answer with the same file settles one, and it settles no question asked without that file. The row says that it was asked about a file of their own, and nothing about the file. A fix for the same words tells nobody that their question about a file is answered, unless they sent a request: it may not be about their file. A down vote isn't listed, since it can be about what the file said, which no admin sees. The person's own question is theirs to word: if they type the file's words into it, it's stored like any question.
- **View as and connected apps never use a file.**

## How it's added

- **The page learns from its shell data whether files are on.** Off, on the demo and in View as, it loads no code for them, asks nothing about them and looks as before.
- **The chip is the chat's, not the question's.** It names the file and says "for this whole chat", in the dashed edge that marks "Your file" in an answer. The page sends the file's id with every question while it shows, except with a saved question asked again, which keeps its own.
- **Send waits until the file is read,** and in a saved chat until the page knows whether it has one. Otherwise a question could go without the file while the person thinks it went along. If that check fails, or the code for files can't be loaded, the page says so and lets questions go.
- **The page never cuts off a read.** Brain takes a person's next file only once the last read has ended, and one whose page went away can hold that up for 4 minutes. So a file that takes another's place waits in the page. So does one added while a new chat's first question runs: it's sent once, for the chat that question makes, also when the person leaves before that chat has its id: then it's sent once the question ends (#618). If no chat came of it, the page says the file wasn't added.
- **A question whose file is gone is asked again as a new one,** with another file or none. As a retry it would keep the file that's gone.
- **The composer says how long a file can be used, not when it's deleted,** and that pictures next to its text aren't read.
- **The admin's switch is the connector state the routes already check** (`POST /admin/connectors/state`), so it's in Activity like the others. It can't be turned on where nothing can read a file.
- **It says when it reads the file.** The progress step holds no name.

## How it holds

- **What the file says is untrusted.** It's bounded, reaches the model as one JSON string, and comes back only as quotes to its owner. A turn with a file offers no tool that writes.
- **D1 decides every race.** Taking a file for reading and counting the day are one transaction, and it's taken once. A person's next file waits until the read has really ended, also when they removed the one being read. The text is stored only if the row is still there and the switch still on, so a chat deleted halfway leaves nothing.
- **Hostile files meet the limits uploads already have,** and tighter ones for scanned pages, text and memory.
- **Memory is shared by rule** (`workers/ingestion/src/memory.ts`). On one Worker instance, a chat's file is never held beside an upload. The upload waits for the chat files already there, a minute or two at most, and goes before any new one. Chat files are read one at a time, and up to 40 MB of them may arrive meanwhile, so one person who stalls doesn't hold up the rest. A file waits up to 20 seconds for room and 20 for its turn, and is then turned away with "Try again in a minute".
- **No new binding.** Brain reaches the reader through the private Ingestion entrypoint it already has (`DRIVE_ACCESS`). The name no longer says all it does. Renaming it changes the Workers' configuration, so that's a separate choice.

## What follows

- **File quotes are stored apart from `evidence_snapshots`,** in a table of their own. A Brain rolled back to before files would show anything in `evidence_snapshots` as company evidence. The same goes for Activity, To fix and the source-changed check, which read that table.
- **After it's turned on, a rollback to before this record stops the clean-up.** The rollback runbook says what to do.
- **D1's own backups keep deleted rows for up to 30 days** ([Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)). Only a restore of the whole database could bring one back, and the clean-up then deletes it again once its 24 hours are over. The admin's switch and the composer promise no more than this.
- **A 12 megapixel photo inside a PDF is refused** with its reason: a page may take 53 MB, half of what an upload's may, which leaves room for others to arrive. An A4 page scanned at 300 dpi usually fits (49.8 MB), but not one saved at full colour resolution (74.7 MB). The same photo added as a JPEG is read.
- **Pictures on a page or in a Word file with text of its own aren't read,** as for uploads. A chart in a report is missing from the text. The composer says so.
- **During a long sync or a large upload, files in chats may be turned away more often,** since uploads go first.
- **Before the switch: on staging, add the heaviest file that's allowed while an upload with a full-page photo is read.** Both must finish. The memory figures are measured for uploads and worked out for the two together.
- **A file added before a chat's first question has no chat yet.** The transaction that saves that question ties it to the chat, so of two first questions sent at once with one file, one is saved.
