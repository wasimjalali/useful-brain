# Chat, answers and the evidence inspector

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Chat: ask a question and get a cited answer
  Path:     /chat, type a question, send
  Selector: the composer textbox, role "log" (the thread), role "status" in it (progress line), citation links, buttons "Source 1: <document>, <section>"
  Expected: a progress line while the turn runs, then an answer where every paragraph cites current-turn evidence, with a chip per source whose name holds its visible words; the turn persists with its evidence snapshot. The thread follows new content only while the reader is at its bottom: a reader who scrolled up stays put until they scroll back down or send, and "Scroll to end" jumps to the newest turn.
  Covered:  src/components/chat/chat-view.test.tsx, src/components/chat/use-chat-turn.test.tsx,
            src/components/chat/chat-workspace.test.tsx,
            src/components/chat/answer/answer.test.tsx, src/app/chat-actions.test.ts,
            src/app/api/turns/[requestId]/route.test.ts, workers/brain/test/chat-progress.test.ts,
            workers/brain/test/conversations-d1.test.ts, src/lib/answer/contract.test.ts,
            e2e/workspace-member-flows.spec.ts

Chat: composer
  Path:     /chat, the question field (empty state, then the dock under the answers)
  Selector: textbox "Question", button "Send" (turns into "Stop" while an answer runs)
  Expected: Enter sends and Shift+Enter adds a line; an IME Enter (isComposing or key code 229) and empty or whitespace text never send; disabled until sources are ready; Send turns into Stop on the same button, which calls stop once and is disabled while stopping; focus stays in the field after sending, after Stop and when a picked suggestion fills it; pasted and sent control characters become spaces; the field caps at 2,000 characters, shows a count from 1,800 and says when a paste was cut, in a status region that's always on the page; it grows to 192px, then scrolls, shrinks when cleared and is measured again when its column changes width.
  Covered:  src/components/chat/chat-composer.test.tsx, src/components/chat/chat-workspace.test.tsx,
            e2e/composer.spec.ts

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
  Expected: cited and retrieved chunks with source, section, chunk id, generation, channel and rerank scores; hovering a citation highlights the passage; an admin's retrieval details open and close (remembered), with the ids in tooltips and a copy button that says Copied or Copy failed; denied chunks never appear.
  Covered:  src/components/chat/evidence/evidence.test.tsx, src/components/chat/answer-view.test.ts,
            src/lib/retrieve/trace-leak.test.ts, e2e/workspace-member-flows.spec.ts

Chat: document reader
  Path:     evidence, Open document
  Selector: complementary "Document", buttons "Back to evidence", "Open in Library" and "Close"
  Expected: the full readable document with the cited spans highlighted; unreadable ids are not found.
  Covered:  src/components/chat/evidence/evidence.test.tsx, workers/brain/test/documents.test.ts,
            e2e/workspace-member-flows.spec.ts

Chat: View as banner
  Path:     an admin using View as from People
  Expected: a banner names the person; answers use their grants; nothing is stored.
  Covered:  src/components/chat/chat-view.test.tsx, workers/brain/test/assume-principal.test.ts
