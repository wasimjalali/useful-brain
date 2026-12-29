# Chat, answers and the evidence inspector

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Chat: ask a question and get a cited answer
  Path:     /chat, type a question, send
  Selector: the composer textbox, role "log" (the thread), role "status" in it (progress line), list "Sources found", buttons "Citation <n>", groups "Source: <document>" with buttons "Open citation <n>: <section>", button "Evidence, <n> passages"
  Expected: a progress line while the turn runs, then an answer where every paragraph cites current-turn evidence, with a small outlined number per citation in the text and a sources row under it: one pill per cited document (its name, then a button per citation in it, each named with its visible words), then "Evidence" with how many passages the search read; the turn persists with its evidence snapshot. The answer arrives only after its citations pass the check, then shows in a few quick steps in place (all within about 150 ms, chips with their words), its sources and actions settling in after them within 400 ms; reduced motion and stored answers show it at once.
            With Brain's EARLY_PARAGRAPHS=on (decision 0015), a paragraph shows above the progress line as soon as it passes the same checks and nothing later can change it. Its numbers are the finished answer's, but open nothing until the answer is done. The finished answer takes its place without replaying it, and only what's new is revealed. A screen reader hears the answer once, when it's finished. Tables, refusals and answers in View as show only when finished.
            Between two versions of the same policy, the answer quotes the one in effect today (UTC): the latest whose effective date has passed, never one that starts later unless the question asks about it. A document without a valid date counts as unknown, not old, and a later date never beats the topic's own policy document. The host decides when this matters: a search of the turn found a document that isn't in effect yet, or two whose titles name one policy (case, punctuation, years and version or draft marks aside: "Travel Policy 2025" and "Travel Policy v2 (final)"). Only then does the model read the rule and each document's status and date. An answer never states them unless a quoted sentence does.
            Words wrap near 75 characters (512px). A table or code block lines up with the words, unless one in that answer needs more: then it grows, up to the full 720px column, which the sources row, the actions and the composer keep.
            Each paragraph is Markdown drawn by Streamdown (decision 0011): tables, lists, bold, code and quotes, never a link, a picture or raw HTML; a sentence of one or two words shows only when its paragraph is, word for word, one whole "Label: value" line of a passage it cites ("Impact: Critical."), whether the draft or a follow-up pass quotes it, and the host adds no citation to that paragraph. A piece of a line, a section's or "#" heading, a table cell, a line with a bracketed number and a chunk's last line are refused. So is a line above or below another with no list marker, blank line or full stop between them. A heading in plain text looks like any other line and passes;
            citation numbers side by side in a table cell stay on one line;
            an answer's table is one cited block that keeps its header: each column repeats the header of its own column in one cited table (a table split across chunks reads its rows under the header the unbroken run of chunks before it leads back to, when retrieved; a retrieved chunk that stops inside a table brings the next ones, up to four a search and only those the asker may read, so no rows go missing: decision 0016), and each row is one row of that table read through those columns, cells compared whole; a citation column is dropped;
            rows copied without a header (or an OCR'd table's raw lines) become that cited table under its header, and one-row tables under the same header in a row become one table. A delimiter row with the wrong number of cells is written again from the header first, so the table shows whole. A citation after the header row isn't counted as a column. If that header has no closing pipe and the closed row below holds the label in a column of its own, the pipe is added and the table shows whole.
            The question goes to POST /api/turns (same-origin JSON only), not a server action, so Stop and feedback never queue behind a running answer. The thread follows new content only while the reader is at its bottom: a reader who scrolled up stays put until they scroll back down or send, and "Scroll to end" jumps to the newest turn.
            On a blank chat, the code that draws answers, the evidence panel and the reader loads once the page is idle, before a first answer can arrive; a panel opened sooner says "Loading" until it's there. If that code can't load, the panel closes with a toast and the next open tries again. On every chat, the quote card's code loads the same way: a card asked for sooner shows when it's there, and a click on the number opens the reader either way.
            The chat's title is its h1 at every desktop width; a blank chat's heading is "Ask about <company>", the workspace's company name (smaller below 640px). Under it, "Answers come from the <n> documents you can read, with citations." links to the Library (no number in View as, where the count would be the admin's). A blank chat opens with focus in the field, unless a window or another field already has it.
  Covered:  src/components/chat/chat-view.test.tsx, src/components/chat/late-parts.test.tsx, src/components/chat/use-chat-turn.test.tsx,
            src/components/markdown/markdown.test.tsx, src/components/markdown/marks.property.test.tsx,
            src/components/chat/chat-workspace.test.tsx, src/components/chat/reveal.test.tsx,
            src/components/chat/answer/answer.test.tsx, src/components/chat/post-turn.test.ts,
            src/app/api/turns/route.test.ts, src/lib/cf/same-origin.test.ts, src/lib/chat/ask-input.test.ts,
            src/app/chat-actions.test.ts, src/app/api/turns/[requestId]/route.test.ts,
            workers/brain/test/chat-progress.test.ts, workers/brain/test/conversations-d1.test.ts,
            workers/brain/test/follow-up.test.ts,
            src/lib/answer/contract.test.ts, src/lib/answer/in-force.test.ts, workers/brain/test/table-continuation.test.ts,
            src/lib/models/workers-ai-citation-repair.test.ts,
            src/lib/agent/early-paragraphs.test.ts, src/lib/models/streamed-chat.test.ts,
            workers/brain/test/early-paragraphs.test.ts,
            e2e/workspace-member-flows.spec.ts, e2e/visual.spec.ts

Chat: a source changed since the answer
  Path:     a stored answer, opened after a document it cites got new text
  Selector: "<document> has changed since this answer." under the sources row, button "Ask again"
  Expected: when the live version of a cited document no longer holds a sentence or table row the answer took from it, one quiet line under the sources names the document; more than one is still one line ("Parental Leave Policy and 2 other sources have changed since this answer."). Ask again asks the same question again as a new turn in this chat (what Retry does on an answer, see "Chat: retry, cancel and unavailable") and is disabled while an answer runs.
            A quoted sentence, list item or table cell has to stand whole: a condition added to it ("5 days only with approval"), fewer people it holds for ("Only senior employees..."), a figure that grew ("1,000" to "1,000,000") or a list newly opened or nested under it is a change. So is a new line right above or below it where none stood before ("5 days⏎If your manager approves."). A line that starts with a capital or a figure starts a new item, so text with one item per line (a PDF, a scan, a CSV) is read line by line. A part quoted from a longer sentence only has to be there still. Table answers are compared cell by cell.
            It stays silent on purpose when the document was only re-indexed or given a new title, when only text the answer didn't use changed (also a new sentence right after the quoted one), when only formatting changed (a link around words already there, a line break tag, a list renumbered "1." to "2."), when a rollback made the cited text live again, when a synced file was only read again, renamed or moved in Drive (a scan or PDF whose reader words a line differently or finds one it missed), and when the same words still stand anywhere else in the document.
            A short "Label: value" line ("Impact: Critical.", up to 8 words) is different, since other sections often say the same: it has to stand in the section it was cited from, and a section that's gone or has a new name counts as changed. Where several sections share that heading, any of them counts, and a line under no heading is looked for in the whole document. Punctuation and signs in a sentence (a currency sign, "%" or a minus) aren't compared, as in the check that let the answer through, so a change of one alone isn't noticed.
            Also left alone:
            - A condition added on a new line beside words that already had a line right there, when it starts with a capital or a figure ("5 days⏎HR approval required"): it reads as the next item.
            - A figure of up to three digits that opens a block and ends in "." or ")" ("30. Ask HR." to "60. Ask HR."): it reads as a list number.
            - A condition added as a "•" or "a)" list, or a new item in a list that was already under the sentence.
            - A changed link target under the same words.
            It shows the line, though nothing changed in meaning, when: a list newly under the sentence sets no condition, a footnote mark is added, removed or renumbered (marks are compared as text), a list was already under a sentence whose cited version is no longer stored (the passage may be cut above it), a link adds words, a list is renumbered "1." to "1.1", a Drive scan or PDF last read before its bytes were recorded is renamed or moved and the reader words a line differently, or wrapped text is re-wrapped so that a quoted part no longer begins or ends at a line starting with a capital or a figure.
            It also does for "Label: value" lines without a full stop when the blank line between two of them or their bullets are removed, or when the line break between two becomes a line break tag.
            A GitHub file that was moved or renamed by path gets a new document id, so to old answers its document is gone, even if it was edited too.
            It's judged with the reader's own read rights now. A document they can't read any more and one that was deleted both show nothing, as neither can be told from the other. A just finished answer never shows the line, and View as never does.
  Covered:  workers/brain/test/answer-source-changed.test.ts, src/lib/store/changed-sources.test.ts, workers/brain/test/page-round-trips.test.ts,
            src/components/chat/chat-view.test.tsx, src/components/chat/answer/answer.test.tsx, e2e/visual.spec.ts

Chat: live progress
  Path:     /chat, send a question (also View as, and a follow-up)
  Selector: role "status" in the thread, list "Sources found"
  Expected: Three decorative dots move with the displayed step. They breathe on start, sweep while searching, gather when sources arrive, highlight in sequence while reading, bounce while writing and converge while checking citations. They stay still for no sources or reduced motion.
            The line shows only steps the run sent, newest wins, each held at least 260 ms: "Starting", "Searching 42 documents", "Found 6 sources", "Reading 8 passages", "Writing", "Checking citations". It says nothing before the server takes the send but keeps its height. A "· 12s" clock shows from the first whole second, anchored on the turn's start and hidden from screen readers.
            "Reading" comes once, after the sources of every search that ran together, also when some or all of them failed, and never waits for a later round's searches. Up to 4 source titles show as found, the rest counted, until the answer's first paragraph shows; titles are only ones the asker (or the person viewed as) can read. Brain stores each turn's steps in its own channel on the conversation Durable Object (turn:<principal>:<requestId>, so only the asker can read it) and streams them as server-sent events through GET /api/turns/<id>/events, with a 15 s ping; the client reconnects from the last step with a backoff and falls back to the 2 s poll after 3 drops in a row (View as has no poll).
            The poll's reply also names the turn's chat and message, by id, to its asker only, so a new chat is known even when no live step arrived.
            The poll ends the turn as failed after 3 not-found or forbidden answers in a row (the turn is gone or isn't the asker's).
  Covered:  src/components/chat/live-turn.test.ts, src/components/chat/task-clock.test.tsx,
            src/components/chat/turn-feed.test.ts, src/components/chat/use-chat-turn.test.tsx,
            src/components/chat/answer/answer.test.tsx, src/components/chat/chat-view.test.tsx,
            src/lib/cf/turn-events.test.ts, src/app/api/turns/[requestId]/events/route.test.ts,
            workers/brain/test/turn-events.test.ts, workers/brain/test/turn-progress.test.ts, workers/brain/test/parallel-searches.test.ts

Chat: reattach after a reload
  Path:     reload /chat/<id> (or open it from the rail) while its newest answer is still running
  Selector: role "status" in the thread
  Expected: the question shows as pending with its live steps replayed and the clock counting from the turn's start; when the turn ends the stored answer shows (revealed if it finished while watched), or says it couldn't be loaded. A turn older than 10 minutes isn't reattached. Going back to a chat in the same tab does the same behind what it last showed (see "Shell: fast first paint and instant switching"). Checked paragraphs that already showed come back with the steps, once each.
  Covered:  src/components/chat/use-chat-turn.test.tsx, src/components/chat/chat-revisit.test.tsx, workers/brain/test/turn-events.test.ts

Chat: a finished answer's steps
  Path:     any stored answer
  Selector: button "Answered in <n> s" at the end of the answer's actions row
  Expected: how long the answer took, on one line (a narrow column cuts it with an ellipsis); it opens to one row per stored step with its time. The search step's time is the time at least one search was running: searches that overlap count once, the model's thinking between rounds not at all. Without stored steps it's plain text; without a time it reads "Searched N times, M steps". Only step names and times reach the page: no queries, ids or scores.
  Covered:  src/components/chat/answer/answer.test.tsx, workers/brain/test/turn-events.test.ts, src/lib/brain/turn-trace.test.ts

Chat: composer
  Path:     /chat, the question field (empty state, then the dock under the answers)
  Selector: textbox "Question", button "Send" (turns into "Stop" while an answer runs)
  Expected: Enter sends and Shift+Enter adds a line; an IME Enter (isComposing or key code 229) and empty or whitespace text never send; disabled until sources are ready; Send turns into Stop on the same button, which calls stop once and is disabled while stopping; focus stays in the field after sending, after Stop and when a picked suggestion fills it; pasted and sent control characters become spaces; the field caps at 2,000 characters, shows a count from 1,800 and says when a paste was cut, in a status region that's always on the page; it grows to 192px, then scrolls, shrinks when cleared and is measured again when its column changes width.
            An unsent question is kept for each chat, and one for the blank chat, while the tab lives: switching chats or pages and coming back finds it. It goes on send, on a reload and on sign-in or sign-out, in this tab or another: a tab that finds someone else signed in loads itself again. New chat (the rail, Cmd+N or Search) brings back the blank chat's one; chosen again on the blank chat, it empties it. View as neither shows nor keeps one.
  Covered:  src/components/chat/chat-composer.test.tsx, src/components/chat/chat-revisit.test.tsx, src/components/chat/chat-workspace.test.tsx,
            e2e/composer.spec.ts

Chat: starter questions
  Path:     /chat, a new chat (not a scoped one)
  Selector: list with four buttons "<question> <department>", button "Shuffle"
  Expected: four questions under the composer, drawn from a curated pool of 26 across eight departments. Brain sends every one whose document the asker can read (the retrieval ACL predicate decides), so Shuffle needs no second call; the demo offers its six scripted ones. Each new chat opens on a fresh four, from different departments when the pool has them, and no question comes back in the tab until all have shown. Picking one fills the composer and focuses it.
            Shuffle swaps in four others, row by row in under 400 ms, keeps focus on itself and reads the new ones out politely. It isn't offered when four or fewer can be read. The list keeps its height, and the server renders only its space, so nothing jumps.
            Left alone, one row at a time turns over every 8 s until each question has shown once. It holds still while a question is typed, the pointer or keyboard focus is on the list or the tab is hidden, and stays still with reduced motion or once Shuffle was used.
  Covered:  src/components/chat/answer/starter-questions.test.tsx, src/components/chat/answer/starter-deck.test.ts,
            src/lib/store/suggestions.test.ts, workers/brain/test/chat-suggestions.test.ts,
            workers/brain/test/demo-mode.test.ts, e2e/workspace-member-flows.spec.ts, e2e/visual.spec.ts

Chat: ask about one document
  Path:     /chat?scope=<document id> (the reader's Ask about this, Search's Ask about this)
  Selector: group "Asking about <title>" with button "Ask about every document instead", textbox "Question"
  Expected: a new chat with the document open in the reader beside it (from 1200px; narrower, no sheet opens over it, and focus is in the field) and a chip above the field naming it (below 640px, where the rail leaves a narrow column, it shows just the name, wrapped over as many lines as it needs); the field says "Ask about this document" and no starter questions show (they are about other documents). The first question is about that document only; the chip goes once it's asked, and so does the URL's scope once the chat has its own address (in View as, at once). If that question fails before it's stored, the chip is back and the next one is about the document too.
            Dropping the chip asks about every document instead and takes the scope out of the URL. New chat starts unscoped, whether or not the scoped question was asked. Under 1200px a new answer stays uncovered: only an open panel follows it. There, a document that can't be read or loaded says so in a toast. In View as the reader doesn't open by itself (it would read with the admin's own rights). A document the person can't read isn't found.
            Asked from a document open beside a saved chat, that chat makes way for the new one and is one Back away.
            A question sent right after New chat or Ask about this, before that page is here, shows as pending and is asked once the page is: in the new chat, about its document. Going elsewhere first (also to a new chat about something else), or Stop, leaves it unsent in the new chat's field. New chat takes the View as banner down at once.
            The document belongs to that question, not to the chat: Retry and Ask again on it (but not on an answered request, see "Chat: honest refusal") search that document only, also after a reload, and later questions search every document. If the person can't read the document any more, Retry and Ask again say it isn't found, as a first question about it does. Questions asked before this was stored search every document when asked again.
  Covered:  src/components/chat/chat-view.test.tsx, src/components/chat/chat-revisit.test.tsx, src/components/chat/use-chat-turn.test.tsx,
            workers/brain/test/chat-retry.test.ts, workers/brain/test/turn-integration-tools.test.ts,
            e2e/workspace-member-flows.spec.ts, e2e/visual.spec.ts

Chat: honest refusal
  Path:     ask something the readable corpus can't answer
  Selector: buttons "Edit question", "Search documents" and "Request this document"
  Expected: the not-enough-evidence answer with how many documents were searched, no invented citations, and three next steps. Edit question puts the question back in the field with the cursor at its end. Search documents opens Search on its Documents tab with the question already searched for (not in View as: search reads with the admin's own rights). Request this document asks an admin for it, once, and becomes "Requested"; the other two stay.
            Once an admin resolves the request, a refusal from before that shows Answered (Edit question becomes Ask again) or Declined. A refusal from after it isn't covered by that outcome: it says how the last request ended and offers Request again, which opens the request again. Both put the question back in the field. Ask again, once a request was answered, is a new question to every document the person can read, because the answer may be in another one. Edit question sent unchanged stays on its document and is read where it was first asked, as Retry does; edited, it's a new question. Two questions are the same only when their whole text matches, ignoring case and spacing. In View as there's nothing to request.
  Covered:  src/components/chat/chat-view.test.tsx, src/components/chat/answer/answer.test.tsx, workers/brain/test/chat-document-request-text.test.ts,
            src/lib/agent/host-grounding.test.ts, e2e/workspace-member-flows.spec.ts

Chat: an answer with a missing part
  Path:     ask for two or three facts in one question when one of them is in no document you can read, or ask while one of the turn's searches fails
  Selector: the answer's last paragraph
  Expected: when the model finds part of what was asked and says the rest isn't in the documents, the cited paragraphs show and a last line says "I couldn't find part of this in the documents you can read. Try asking for that part on its own." It doesn't show when a second look finds the missing part. An answer that leaves a part out without saying so gets no line.
            A turn that ran out of searches is stricter: with at least two different cited paragraphs found, each quoting a passage, those show with their citations, exactly as checked, and the same line follows. The line cites nothing and names nothing. It's part of the answer: a reload, Copy, Search and View as have it too, and Activity counts the turn as Answered. Different paragraphs usually mean different facts, but the check compares words, not meaning: two documents saying one fact in other words count as two. A sentence under two citations, a piece of another paragraph or a section heading doesn't count. There, one found paragraph or a question for one or two facts gives the refusal.
            When a search fails or times out beside others that worked, one cited fact is enough: the checked paragraphs show with the same last line. A search that hangs until its 10 second limit takes nothing from the ones that finished beside it. With no cited fact, or with a ticket proposed, that turn is unavailable, never a refusal.
  Covered:  src/lib/agent/partial-answer.test.ts, workers/brain/test/partial-answer.test.ts, src/lib/answer/contract.test.ts,
            src/components/chat/answer-view.test.ts

Chat: retry, cancel and unavailable
  Path:     a turn that fails or is stopped
  Selector: button "Retry", role "alert"
  Expected: a backend failure that leaves no cited fact says the knowledge base is unavailable and keeps the question; Retry stays in the same conversation, and the question keeps its place in it, also after a reload, and is read against the turns before it, whatever was asked since; every Retry is disabled while an answer runs; an answer's Retry turns its glyph once when pressed; a stop is recorded as cancelled, never as an answer. Stopping a new chat's first question moves the address to that chat at once. A stopped question keeps Retry after leaving the chat or a reload, and in another tab that was following it. Checked paragraphs that showed before the failure or the stop stay above that line until the page is reloaded; they aren't stored. When the connection drops after a new chat's first question started, Retry stays in that chat, on the document the question was about.
            After a lost connection, Retry first asks Brain what became of that question. Still being written: the failed card goes and the running answer shows, live. Finished: the answer shows in the card's place. Neither asks nor pays again, and a new chat keeps its one place in the rail. Stopped or failed there, or never received: the question is asked, as above. If Brain can't be reached, nothing is asked: the card stays and says the knowledge base is unavailable. View as stores no chat, so its Retry always asks.
            Retry or Ask again on an answer asks its question again at the end of the chat, read against the turns that stood before it, not the chat's newest topic. Asking the new copy again, or retrying it after it failed or was stopped (also after a reload), reads it in that same place. The next typed follow-up is read against the newest turns, the new copy included.
  Covered:  workers/brain/test/chat-retry.test.ts, workers/brain/test/follow-up.test.ts, workers/brain/test/turn-cancellation.test.ts,
            workers/brain/test/turn-availability.test.ts, workers/brain/test/early-paragraphs.test.ts,
            src/components/chat/use-chat-turn.test.tsx

Chat: copy an answer
  Path:     an answer's actions row
  Selector: button "Copy"
  Expected: the answer goes to the clipboard as plain text, worded and numbered as it shows on screen (tables as rows of "a | b" under their header, lists with their markers, struck words inside ~~, no other Markdown signs or link addresses), then "Sources": a line per cited section with its numbers and document, in citation order, each once. A refusal has no Copy. The glyph turns into a check for 1.5 s, announced politely ("Answer copied"). A failed copy shows no check and says "The answer could not be copied."
  Covered:  src/components/chat/answer-copy.test.tsx, src/components/chat/answer/answer.test.tsx, src/components/chat/chat-view.test.tsx

Chat: feedback
  Selector: buttons "Good answer" and "Bad answer"
  Expected: one vote per person per answer, which they can switch or clear. A thumbs down saves at once; then four optional chips (Wrong, Outdated, Incomplete, Missing source) end the actions row, one of which can be picked, changed or cleared. A thumbs up or clearing the vote clears the reason, and a stored reason shows again after a reload. Picking a reason shows "Thanks" just under that chip while it stands, and nothing moves for it, also where the chips take two lines or the steps are open. A screen reader hears that a reason can be given once per down vote.
            The thumb gives as soon as it's pressed, then lifts and tilts (up) or dips (down) and fills with ink, which stays while it's the vote; the reasons follow it out, all within 350 ms and while every button still works. Switching empties one thumb as the other fills, and clearing only fades the ink; either one during the motion lets the thumb settle from where it is. The motion plays once: coming back to the page or turning Reduce motion off never replays it. A stored vote, or one that comes back when a save fails, shows filled and never moves. With reduced motion the ink and the chips show at once and nothing moves.
            Quick clicks end with the last choice saved; a failed save shows what's stored. View as has no feedback.
  Covered:  src/components/chat/chat-view.test.tsx, src/components/chat/answer/answer.test.tsx, workers/brain/test/chat-feedback.test.ts,
            e2e/workspace-member-flows.spec.ts

Chat: a ticket with details missing
  Path:     "Create a ticket: my badge doesn't open the door"
  Selector: the answer's text
  Expected: no card and no quotes, but a line that says what's missing: "I haven't prepared a ticket yet. Tell me which customer it's for. The Support desk only takes tickets for a customer." It names the customer, the priority (P0 to P3) and the subject, only those that are missing. Nothing is recorded for approval. Answering in the same chat can bring the card. Activity counts the turn as Answered.
  Covered:  src/lib/agent/partial-answer.test.ts, src/lib/answer/contract.test.ts, workers/brain/test/approval-answer.test.ts

Chat: approve an action
  Path:     an answer that proposes a ticket
  Selector: buttons "Approve and run" and "Deny"
  Expected: the card names what the ticket holds (Desk, Priority, Customer, Subject) and says "Approves only this ticket. Any change asks again."; once created it shows customer, subject and time (the viewer's own; UTC, labelled, until the page is live); approval binds the exact arguments; an approved run creates one SUP ticket, viewable at /tickets/<id>.
  Covered:  src/components/chat/approval-card-view.test.ts, src/components/chat/answer/answer.test.tsx,
            workers/brain/test/approval-start.test.ts, workers/brain/test/approval-answer.test.ts,
            workers/brain/test/create-ticket.test.ts, workers/brain/test/tickets-route.test.ts,
            src/app/(app)/tickets/[id]/page.test.tsx

Chat: citations and their quote cards
  Path:     an answer's citation numbers and sources row
  Selector: buttons "Citation <n>", dialog "Citation <n>" (the quote card) with button "Open at passage", buttons "Open citation <n>: <section>"
  Expected: each number is a small quiet outlined superscript; hovered, focused from the keyboard or the reader's current citation, it turns ink, and so do its source button, its evidence card and its span in the reader. Resting the pointer on a number (180 ms) or tabbing to it opens a quote card placed under it from its own box (above when there's no room): the document, the section, the cited version's effective date, "Review overdue" when the live document is past its Review by date, and the passage, scrolled to the relied-on sentences, which are highlighted; a long passage scrolls in the card, its cut edge faded. The dates show only while the person can read both the cited and the live version. While a card is open, moving to another number swaps it at once. A click on a number, a source button, a document's name in the sources row or Open at passage opens the reader at that passage. The source pill is outlined in ink while the reader is on one of its citations.
  Covered:  src/components/chat/chat-view.test.tsx, src/components/chat/evidence/evidence.test.tsx,
            src/components/chat/answer/answer.test.tsx, src/components/chat/answer/late-quote-card.test.tsx, e2e/workspace-member-flows.spec.ts, e2e/visual.spec.ts

Chat: evidence inspector
  Path:     an answer's "Evidence" button
  Selector: button "Evidence, <n> passages" (pressed while its panel shows), complementary "Evidence", heading "Cited in this answer", button "Also read, not cited", button "Retrieval details" (admins) and table "Retrieved passages", dialog "Evidence" (the sheet below 1200px)
  Expected: each answer's Evidence button opens the panel on that answer and closes it again. The cited passages come first, each drawn as Markdown with the relied-on sentences highlighted in place (a table stays a table, and in it the rows the answer used are highlighted, never the header) and Open document; hovering a citation highlights its passage. "Also read, not cited", collapsed, lists the other passages the search read, one line each, and a line opens its document (no spans; a citation into that document then loads its spans). Admins only, also collapsed every time: "Retrieval details", a summary (the answer's own retrieval mode: hybrid when a passage has a vector score, passages, documents) and a table of rank, passage, rerank score, Cited or Read and a copy button for the chunk id that says Copied or Copy failed, then the generation. Members never see scores or ids; denied chunks never appear. Older links naming the Retrieved tab open the panel too.
  Covered:  src/components/chat/evidence/evidence.test.tsx, src/components/chat/answer-view.test.ts,
            src/components/chat/chat-view.test.tsx, src/lib/retrieve/trace-leak.test.ts,
            e2e/workspace-member-flows.spec.ts, e2e/visual.spec.ts

Chat: document reader
  Path:     a citation, a source button, or evidence, Open document (also a Library row, see library.md)
  Selector: complementary "Document", buttons "Back to evidence", "Contents", "Expand" and "Collapse", "More" (menu items "Copy link" or "Copy link to passage", and "Download original"), "Close document", group "Citations" (buttons "Previous citation" and "Next citation"), dialog "Contents", separator "Resize panel", complementary "About this document", button "Ask about this"
  Expected: the full readable document's extracted text (it takes focus, so the keyboard scrolls it), each section drawn as Markdown (tables, lists, code; https links open in a new tab, pictures show their words), no format badges. 
            Only the answer's stored spans are highlighted (in a table, the rows the answer used, matched cell by cell under their column names; a row that fits more than one way isn't guessed, and a header never counts; answers saved before this get them too), each with its number in the left margin (inline inside a table), and the current citation's span is strong and scrolled to the upper part of the view; a span that crosses cells or bold text is highlighted in every piece. Beside the chat it stays quiet: the title, the text and, when the document holds cited spans, a full-width footer bar under the text (a hairline above it, never over the scrollbar) with a stepper that moves through them in reading order and wraps at the ends (a margin number moves it too). Opened with no current citation it shows the count ("N citations"); Next goes to the first and Previous to the last. A polite live region announces the citation it lands on.
            A click on the citation the reader is already on goes back to its span, also while the reader is still scrolling (Home, then the citation at once). A citation without a stored span opens the document at the cited section. Near a document's end the span shows as high as the text allows. When its width changes (Expand, Collapse, the grip, the window, also across 1200px, where the reader moves between the panel and the sheet) the span, or else the text being read, stays where it was.
            The URL holds the document and its citation (or the section it opened at; a citation without a stored span keeps its section too, so a reload opens there) and, for a citation, the answer it came from, so Copy link gives a link to that passage that marks it, also for an earlier answer (a link without the answer means the latest; one naming an answer this chat doesn't hold opens the document unmarked).
            Contents is collapsed by default and opens only from the header's Contents button (aria-expanded), as a popover under it: the sections, the one in view marked as current and a cited one with its number. Opening moves focus to the section in view and Tab stays in the list; picking one goes there. Escape (closing the list, not the panel), a click outside or a pick closes it, and focus goes back to the button.
            Text read from a picture can hold a table as bare lines ("Date | Day | Occasion"). Uploads and Re-index now store those as a table; for a document with an image file name indexed before that, the reader draws them as one, with the stored spans on the same words. A scanned PDF indexed before that, and the evidence panel's passages, show them as written until the document is indexed again.
            More has Download original when the document's own file is stored: an upload, or a GitHub file that was synced. It saves the live version's file, byte for byte, under its own name, and still does after a re-index, a change of readers or dates, or a rollback. A seeded document has no file, so it isn't offered; the demo stores none. The download uses the same read check as the reader, with the person's own rights (also for an admin in View as); a file they can't read and one that doesn't exist answer alike.
            Expand (from 1200px) fills everything up to the rail and hides the chat or page beside it (out of the tab order); the details show then, as a hairline list: readable by, owner, version, effective date, review-by date and the full file name (wrapping), and Ask about this starts a new chat scoped to the document (see "Chat: ask about one document"). Opened from an answer that used a version with another effective date, Effective gives that version's ("1 May 2024 when answered") and Effective now the live one's. "Review overdue" shows beside the review-by date, and under the title when the reader isn't expanded. In a window too narrow for Expand, the effective date is under the title too ("Effective: 1 May 2024 when answered, now 1 Feb 2026").
            Admins also get "Index" there, collapsed: the retrieval mode, the generation (when the reader came from an answer), how many chunks the live version has and the document id with a copy button. Collapse plays the move back. Below 1200px the reader is the right sheet: it has no Expand, so Ask about this is an icon button in its header, and it opens with focus on the text, so no hint shows and one Escape closes it. The header's icon buttons (Back to evidence, Contents, Expand, Collapse, More, Close document) say their names in a hint on hover or keyboard focus. Unreadable ids are not found.
  Covered:  src/components/chat/evidence/evidence.test.tsx, src/components/chat/evidence/document-reader.test.tsx, src/components/chat/evidence/use-keep-place.test.tsx, src/components/chat/evidence/use-citation-wins.test.tsx, src/components/shell/panel-breakpoint.test.tsx, src/components/chat/chat-view.test.tsx,
            src/app/api/documents/[id]/original/route.test.ts, workers/brain/test/documents.test.ts, workers/ingestion/test/workflow.test.ts,
            e2e/workspace-member-flows.spec.ts, e2e/visual.spec.ts, src/lib/answer/sentence-match.test.tsx

Chat: View as banner
  Path:     an admin using View as from People
  Expected: a banner names the person, their department and how many documents they can read, from the blank chat on (after a reload it says "Viewing as someone else" until the first answer); answers use their grants; nothing is stored, so the question isn't in Activity (each use is audited instead). Citations and sources work as in any answer and name documents by title. New chat (the rail, Cmd+N, Search) and Exit end it.
  Covered:  src/components/chat/chat-view.test.tsx, workers/brain/test/assume-principal.test.ts
