# Admin: To fix

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

To fix: everything wrong with the knowledge, one row per problem
  Path:     /admin/to-fix (admins only), also from Overview's To fix, "See all"
  Selector: list "To fix", region and list "Waiting in the draft" (link "Open sources"), a row's title button (overdue documents), complementary "Document"
  Expected: one list, no tabs or filters. A row is a question or a document past its Review by date. Its second line says what's wrong, then who it affects: "No answer · 6 people · 2 requests · yesterday", "Marked outdated · 4 people · Travel and Expenses Policy · today", "Review overdue · Review by 30 Nov 2026 · cited to 12 people".
            The same question asked, requested and voted down is one row, matched by its words whatever the case or spacing and headed by the newest wording. A follow-up also shows what was asked before it. People are counted once each; the rows that affect most people come first, then the newest.
            Questions with no answer and down votes count for 30 days, an open request until it's resolved. A question goes once its asker got an answer to the same words and didn't vote that down. "Marked ..." follows the reason most voters gave; "Voted down" is a vote with no reason.
            A bad answer's row names the document it cited most, unless every vote said the source is missing. The admin role gives no read rights: a document this admin can't read is neither named nor listed nor counted. A private document never is.
            Once a problem's fix is in the open draft, its row moves under "Waiting in the draft", offers no step and isn't counted. At most 100 rows show.
            With none left it says "Nothing to fix". A list that can't load shows its error with Retry. In the demo each visitor sees their own questions, with no steps.
  Covered:  src/components/admin/to-fix/to-fix-workspace.test.tsx, src/app/(app)/admin/to-fix/mappers.test.ts,
            workers/brain/test/admin-to-fix.test.ts, workers/brain/test/document-request-outcomes.test.ts,
            workers/brain/test/demo-mode.test.ts, e2e/workspace-member-flows.spec.ts, e2e/visual.spec.ts

To fix: an overdue document is still correct
  Path:     /admin/to-fix, a document row
  Selector: button "Still correct: <title>", status line above the list
  Expected: the title opens the document in the reader beside the list, to check it first. Still correct needs no window: it moves Review by to a year from today in the draft and keeps the document's readers and Effective date. The row goes, focus moves to the line that says the new date, and readers see it once the draft is promoted. Brain refuses a document that isn't overdue and answers "not found" for one the admin can't read. A refusal shows above the list and the row stays.
  Covered:  src/components/admin/to-fix/to-fix-workspace.test.tsx, workers/brain/test/admin-sources.test.ts

To fix: close a question without a document
  Path:     /admin/to-fix, a question row's menu
  Selector: button "More for: <question>", menu items "Resolve request" and "Dismiss", dialog "Resolve request" (buttons "Decline request" and "Mark answered")
  Expected: a question someone sent a request for is resolved: the window shows each different wording, each earlier question it was asked after and how many people sent a request, and warns while a draft is open that its documents aren't live yet. There's no note to write: the people who asked may read different documents, so each sees only Answered or Declined. Brain resolves exactly the requests that were on screen and still open, never by their text, with one audit row in the same batch. Someone who asked since stays open. If another admin got there first, their outcome stands and the page says so.
            A question nobody sent a request for is dismissed at once, and nobody is told. Either way it comes back only when someone asks it again.
  Covered:  src/components/admin/to-fix/to-fix-workspace.test.tsx, workers/brain/test/document-request-outcomes.test.ts,
            workers/brain/test/admin-to-fix.test.ts, workers/brain/test/demo-mode.test.ts
