# Chat, answers and the evidence inspector

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Chat: ask a question and get a cited answer
  Path:     /chat, type a question, send
  Selector: the composer textbox, role "log" (the thread), role "status" in it (progress line), list "Sources found", citation links, buttons "Source 1: <document>, <section>"
  Expected: a progress line while the turn runs, then an answer where every paragraph cites current-turn evidence, with a chip per source whose name holds its visible words; the turn persists with its evidence snapshot. The answer arrives only after its citations pass the check, then shows a few words at a time in place (all within about a second, chips with their words); reduced motion and stored answers show it at once.
            Each paragraph is Markdown drawn by Streamdown (decision 0011): tables, lists, bold, code and quotes, never a link, a picture or raw HTML; an answer's table is one cited block that keeps its header: each column repeats the header of its own column in one cited table (a table split across chunks reads its rows under the header its document's previous chunk ends with, when retrieved), and each row is one row of that table read through those columns, cells compared whole; a citation column is dropped; rows copied without a header (or an OCR'd table's raw lines) become that cited table under its header, and one-row tables under the same header in a row become one table.
            The question goes to POST /api/turns (same-origin JSON only), not a server action, so Stop and feedback never queue behind a running answer. The thread follows new content only while the reader is at its bottom: a reader who scrolled up stays put until they scroll back down or send, and "Scroll to end" jumps to the newest turn.
            The chat's title is its h1 at every desktop width; a blank chat's heading is "Ask about <company>", the workspace's company name.
  Covered:  src/components/chat/chat-view.test.tsx, src/components/chat/use-chat-turn.test.tsx,
            src/components/markdown/markdown.test.tsx, src/components/markdown/marks.property.test.tsx,
            src/components/chat/chat-workspace.test.tsx, src/components/chat/reveal.test.tsx,
            src/components/chat/answer/answer.test.tsx, src/components/chat/post-turn.test.ts,
            src/app/api/turns/route.test.ts, src/lib/cf/same-origin.test.ts, src/lib/chat/ask-input.test.ts,
            src/app/chat-actions.test.ts, src/app/api/turns/[requestId]/route.test.ts,
            workers/brain/test/chat-progress.test.ts, workers/brain/test/conversations-d1.test.ts,
            src/lib/answer/contract.test.ts, e2e/workspace-member-flows.spec.ts, e2e/visual.spec.ts

Chat: live progress
  Path:     /chat, send a question (also View as, and a follow-up)
  Selector: role "status" in the thread, list "Sources found"
  Expected: the line shows only steps the run sent, newest wins, each held at least 260 ms: "Starting", "Searching 42 documents", "Found 6 sources", "Reading 8 passages", "Writing", "Checking citations". It says nothing before the server takes the send but keeps its height. A "· 12s" clock shows from the first whole second, anchored on the turn's start and hidden from screen readers. Up to 4 source titles show as found, the rest counted; titles are only ones the asker (or the person viewed as) can read. Brain stores each turn's steps in its own channel on the conversation Durable Object (turn:<principal>:<requestId>, so only the asker can read it) and streams them as server-sent events through GET /api/turns/<id>/events, with a 15 s ping; the client reconnects from the last step with a backoff and falls back to the 2 s poll after 3 drops in a row (View as has no poll).
            The poll ends the turn as failed after 3 not-found or forbidden answers in a row (the turn is gone or isn't the asker's).
  Covered:  src/components/chat/live-turn.test.ts, src/components/chat/task-clock.test.tsx,
            src/components/chat/turn-feed.test.ts, src/components/chat/use-chat-turn.test.tsx,
            src/components/chat/answer/answer.test.tsx, src/components/chat/chat-view.test.tsx,
            src/lib/cf/turn-events.test.ts, src/app/api/turns/[requestId]/events/route.test.ts,
            workers/brain/test/turn-events.test.ts, workers/brain/test/turn-progress.test.ts

Chat: reattach after a reload
  Path:     reload /chat/<id> (or open it from the rail) while its newest answer is still running
  Selector: role "status" in the thread
  Expected: the question shows as pending with its live steps replayed and the clock counting from the turn's start; when the turn ends the stored answer shows (revealed if it finished while watched), or says it couldn't be loaded. A turn older than 10 minutes isn't reattached.
  Covered:  src/components/chat/use-chat-turn.test.tsx, workers/brain/test/turn-events.test.ts

Chat: a finished answer's steps
  Path:     any stored answer
  Selector: button "Searched N times, M steps" (or "Searched once")
  Expected: a collapsed line under the answer's actions opens to one row per stored step with its time. Only step names and times reach the page: no queries, ids or scores.
  Covered:  src/components/chat/answer/answer.test.tsx, workers/brain/test/turn-events.test.ts

Chat: composer
  Path:     /chat, the question field (empty state, then the dock under the answers)
  Selector: textbox "Question", button "Send" (turns into "Stop" while an answer runs)
  Expected: Enter sends and Shift+Enter adds a line; an IME Enter (isComposing or key code 229) and empty or whitespace text never send; disabled until sources are ready; Send turns into Stop on the same button, which calls stop once and is disabled while stopping; focus stays in the field after sending, after Stop and when a picked suggestion fills it; pasted and sent control characters become spaces; the field caps at 2,000 characters, shows a count from 1,800 and says when a paste was cut, in a status region that's always on the page; it grows to 192px, then scrolls, shrinks when cleared and is measured again when its column changes width.
  Covered:  src/components/chat/chat-composer.test.tsx, src/components/chat/chat-workspace.test.tsx,
            e2e/composer.spec.ts

Chat: honest refusal
  Path:     ask something the readable corpus can't answer
  Selector: button "Request this document"
  Expected: the not-enough-evidence answer, no invented citations, and a document request when a restricted document likely holds the answer.
  Covered:  src/components/chat/chat-view.test.tsx, workers/brain/test/chat-document-request-text.test.ts,
            src/lib/agent/host-grounding.test.ts, e2e/workspace-member-flows.spec.ts

Chat: retry, cancel and unavailable
  Path:     a turn that fails or is stopped
  Selector: button "Retry", role "alert"
  Expected: a backend failure says the knowledge base is unavailable and keeps the question; Retry stays in the same conversation; a stop is recorded as cancelled, never as an answer.
  Covered:  workers/brain/test/chat-retry.test.ts, workers/brain/test/turn-cancellation.test.ts,
            workers/brain/test/turn-availability.test.ts

Chat: feedback
  Selector: buttons "Good" and "Bad"
  Expected: one vote per person per answer, which they can switch or clear.
  Covered:  src/components/chat/chat-view.test.tsx, workers/brain/test/chat-feedback.test.ts

Chat: approve an action
  Path:     an answer that proposes a ticket
  Selector: buttons "Approve and run" and "Deny"
  Expected: the card shows customer, subject and time; approval binds the exact arguments; an approved run creates one SUP ticket, viewable at /tickets/<id>.
  Covered:  src/components/chat/approval-card-view.test.ts, src/components/chat/answer/answer.test.tsx,
            workers/brain/test/approval-start.test.ts, workers/brain/test/approval-answer.test.ts,
            workers/brain/test/create-ticket.test.ts, workers/brain/test/tickets-route.test.ts,
            src/app/(app)/tickets/[id]/page.test.tsx

Chat: evidence inspector
  Path:     an answer, then "Evidence" or a citation
  Selector: button "Evidence", complementary "Evidence", tabs "Cited" and "Retrieved" (each controls its tabpanel), button "Retrieval details" (admins), dialog "Evidence" (the sheet below 1200px)
  Expected: cited and retrieved chunks with source, section, chunk id, generation, channel and rerank scores; hovering a citation highlights the passage, drawn as Markdown with the relied-on sentences highlighted in place (a table stays a table); an admin's retrieval details open and close (remembered), with the ids in tooltips and a copy button that says Copied or Copy failed; denied chunks never appear.
  Covered:  src/components/chat/evidence/evidence.test.tsx, src/components/chat/answer-view.test.ts,
            src/lib/retrieve/trace-leak.test.ts, e2e/workspace-member-flows.spec.ts, e2e/visual.spec.ts

Chat: document reader
  Path:     evidence, Open document
  Selector: complementary "Document", buttons "Back to evidence", "Open in Library" and "Close"
  Expected: the full readable document, each section drawn as Markdown (tables, lists, code; https links open in a new tab, pictures show their words), with the cited spans highlighted in place and the active one's chip scrolled into view; a span that crosses cells or bold text is highlighted in every piece. Unreadable ids are not found.
  Covered:  src/components/chat/evidence/evidence.test.tsx, workers/brain/test/documents.test.ts,
            e2e/workspace-member-flows.spec.ts

Chat: View as banner
  Path:     an admin using View as from People
  Expected: a banner names the person; answers use their grants; nothing is stored.
  Covered:  src/components/chat/chat-view.test.tsx, workers/brain/test/assume-principal.test.ts
