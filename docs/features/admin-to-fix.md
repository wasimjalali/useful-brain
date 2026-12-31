# Admin: To fix

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

To fix: everything wrong with the knowledge, one row per problem
  Path:     /admin/to-fix (admins only), also from the "N things to fix" headline on Overview and Activity
  Selector: list "To fix", region and list "Waiting in the draft" (link "Open sources"), a row's title button (overdue documents), complementary "Document"
  Expected: one list, no tabs or filters. A row is a question, a document past its Review by date or two documents that disagree. Its second line says what's wrong, then who it affects: "No answer · 6 people · 2 requests · yesterday", "Marked outdated · 4 people · Travel and Expenses Policy · today", "Review overdue · Review by 30 Nov 2026 · cited to 12 people", "Documents disagree · IT Handbook and Budget Policy · cited to 3 people".
            A question somebody sent a request for stays after an answer. Once each person on it got a whole answer since they asked, however long ago, its row says "Answered since" and its button is "Mark answered", which closes it as Resolve request does. Writing steps stay in the menu. Nothing closes by itself. An answer in another chat only counts when neither the request nor that answer followed another question or was about one document: "And in Dublin?" needs its own chat.
            The same question asked, requested and voted down is one row, matched by its words whatever the case or spacing and headed by the newest wording. A follow-up also shows what was asked before it. People are counted once each; the rows that affect most people come first, then the newest.
            Questions with no answer and down votes count for 30 days, an open request until it's resolved, or as old as [how long chats are kept](settings.md). A question goes once its asker got an answer to the same words, whatever the case or spacing, and didn't vote that down. An answer that only found a part clears nothing, asked again or retried. "Marked ..." follows the reason most voters gave; "Voted down" is a vote with no reason.
            A bad answer's row names the document it cited most, unless every vote said the source is missing. The admin role gives no read rights: a document this admin can't read is neither named nor listed nor counted. A private document never is.
            A question asked with a file of the person's own is listed when the company's documents had no answer, by its words and "asked about a file of their own": nothing shows the file, its name or what it said. Only an answer with the same file settles it, and that settles no question asked without the file. A down vote on such an answer isn't listed.
            Once a problem's fix is in the open draft, its row moves under "Waiting in the draft", offers no step and isn't counted. At most 100 rows show.
            In a window under 768px a row's step sits under the text instead of beside it, and so does the header's button where it doesn't fit.
            With none left it says "Nothing to fix". A list that can't load shows its error with Retry. In the demo each visitor sees their own questions, with no steps.
            On an install with nothing live yet it says that instead, with "Open Sources" and no "Check documents".
            When the session has ended, the page, a window or a refused change says "Your session has ended. Sign in to continue." with Sign in, which comes back here.
  Covered:  src/app/company-install.test.tsx, src/components/admin/to-fix/to-fix-workspace.test.tsx, src/app/(app)/admin/to-fix/mappers.test.ts,
            workers/brain/test/admin-to-fix.test.ts, workers/brain/test/document-request-outcomes.test.ts,
            workers/brain/test/demo-mode.test.ts, e2e/workspace-member-flows.spec.ts, e2e/admin.spec.ts, e2e/visual.spec.ts

To fix: an overdue document is still correct
  Path:     /admin/to-fix, a document row
  Selector: button "Still correct: <title>", status line above the list
  Expected: the title opens the document in the reader beside the list, to check it first. Still correct needs no window: it moves Review by to a year from today in the draft and keeps the document's readers and Effective date. The row goes, focus moves to the line that says the new date, and readers see it once the draft is promoted. Brain refuses a document that isn't overdue and answers "not found" for one the admin can't read. A refusal shows above the list and the row stays. A document from a connected source has no button: its row says to change it at its source, then sync.
  Covered:  src/components/admin/to-fix/to-fix-workspace.test.tsx, workers/brain/test/admin-sources.test.ts

To fix: add a document for a question
  Path:     /admin/to-fix, then /admin/sources?upload=1&question=<the question>
  Selector: link "Add document"
  Expected: Sources opens its upload dialog showing the question, on one line and cut to 300 characters. The link keeps it through sign-in when the session has ended.
  Covered:  src/app/links-survive-sign-in.test.tsx, src/app/(app)/admin/overview/mappers.test.ts

To fix: write the answer to a question
  Path:     /admin/to-fix, a question row
  Selector: button "Write the answer: <question>", dialog "Write the answer" (textboxes "Title" and "Answer", list "Blanks", region "Drafted from", radio group "Who can read it", "Effective" and "Review by", buttons "Cancel" and "Add to draft"); "Add document" is in the row's menu
  Expected: the window opens at once and drafts a title and a short answer. The model sees only live passages this admin can read, and never a private document, not even their own. Every sentence cites a passage ([1]) or holds a blank ("[Fill in: number of weeks]"); a figure no passage states becomes a blank. The cursor starts on the first blank, the buttons under the text jump to each one, and Add to draft stays off while one is left, in the title too. With nothing to go on it's one blank; if the model can't be reached the admin writes it alone or presses Try again.
            A draft or a suggested fix counts as one of the admin's questions for the day (see "Chat: retry, cancel and unavailable"); over a daily limit the window opens without the model's words and says whose limit it is ("You've used your 200 questions for today." or "Your company has used its 2,000 questions for today."), then "Drafting is back tomorrow at 02:00. Write this one yourself." (the admin's own time). Until they change something, opening the window again asks again.
            The passages show beside the text with who can read each; a title opens the document in a new tab. Readers start as the first restricted source's own, else Everyone. It says how many of the people who asked could read it, with no names, and warns when the readers include people who can't read a source. Dates start as today and a year on. The default readers and the warning count every restricted document the model read, cited or not, because a title or a blank can give one away.
            Closing the window keeps the writing while the page is open. Add to draft puts a Markdown document (the labels removed) into the open draft, opening one if needed: the same checks as an upload, and nobody reads it until it's promoted. The row moves to "Waiting in the draft". A title another document has gets a numbered file name. A re-index draft refuses it and says why. The demo offers no steps. Saving again after a lost answer gives the same document; if the words changed in between, it says an earlier version is already in the draft.
  Covered:  src/components/admin/to-fix/to-fix-workspace.test.tsx, src/lib/fix/draft-answer.test.ts, workers/brain/test/admin-fixes.test.ts

To fix: suggest a fix for a bad answer
  Path:     /admin/to-fix, a question row that names a document
  Selector: button "Suggest a fix: <question>", dialog "Suggest a fix" (quote "Now", textbox "New", list "Blanks", region "Evidence", buttons "Cancel" and "Add to draft", or "Copy wording" and "Upload corrected file"); the row's other step is in its menu
  Expected: it's the row's step when more people voted the answer down than got none, and the document it cited can be read by this admin; else "Write the answer" is, and Suggest a fix is in the menu whenever a document is named.
            The window shows the document's own words beside what they could say instead. Over a daily question limit both sides start the same, and it says only that and when questions are back. Until the wording is changed, opening the window again asks again. The model sees passages of that document and other live passages this admin can read, with the date each took effect, and why people marked the answer; never a private document. Only whole sentences the document really has are replaced, a figure no passage states becomes a blank, and with nothing better known both sides start the same.
            A blank takes the place of the document's own words only when the model names other evidence that is about them. Where the new wording drops any word, a named passage counts only when one of its sentences or table rows, with its section heading and table header, shares at least two words or figures with the replaced sentence, its heading and table header (common words don't count). The other side of a disagreement always counts.
            The document's words stay when no named passage counts, or when only one that doesn't count states a new figure and the rest of the wording brings none.
            The evidence it used shows below with who can read it, or a line says no passage was found to back a change.
            A blank is "[Fill in ...]" in any case, with or without a colon, unless without one it's a Markdown link or reference definition. One the replaced words already had, like a template's, asks for nothing.
            A Markdown or text document takes the new wording as a new version in the open draft, with its readers, dates and title kept. Add to draft stays off until the words differ and no new blank is left. If the document or its readers changed meanwhile, or the draft already changes it, it's refused and says why. That holds for a corrected file too: any other version going live since the suggestion refuses it. A passage the document says twice can't be placed, so the whole text is there to edit. When the model read a document that some of this one's readers can't read, a warning names it.
            For a PDF, Word, Excel or image, Copy wording copies the text and Upload corrected file takes the new file, which keeps the document's readers and dates whatever it's called. A file that didn't arrive can be sent again. A document from a connected source only offers the wording: change it there and sync, then use Mark as fixed.
            Closing the window keeps the wording while the page is open. The row moves to "Waiting in the draft". The demo offers no steps.
  Covered:  src/components/admin/to-fix/to-fix-workspace.test.tsx, src/app/(app)/admin/to-fix/mappers.test.ts, src/lib/fix/suggest-fix.test.ts, workers/brain/test/admin-fixes.test.ts

To fix: mark a question as fixed by a document that changed elsewhere
  Path:     /admin/to-fix, a question row's menu; it's the row's step when the open draft holds a new version of the document its bad answers cited
  Selector: menu item "Mark as fixed" or button "Mark as fixed: <question>", dialog "Mark as fixed" (radio group "Document", searchbox "Find a document" with more than 8, buttons "Cancel" and "Mark as fixed")
  Expected: for a fix made in Drive or GitHub, or a file added from Sources. The window lists the documents in the open draft (once built) and the ones that went live after the question was last asked, the draft's first, each with how many of the people who asked can read it. The document the bad answers cited starts picked when it's in the list. One that nobody who asked can read can't be picked. Only documents this admin can read are listed, never a private one, and not a version that a newer one or a rollback replaced. With none it says what to do.
            Escape closes it and gives focus back to the button that opened it, the row's menu button included.
            One in the draft moves the row to "Waiting in the draft", and people are told when it's live. One that's live already tells them at once, which also covers a Drive folder that publishes by itself. One document can answer several questions. Each mark is one row in Activity, which names neither the question nor the document. If the document changed again or someone asked since, it's refused, says so and the list is read again. The demo offers no steps.
  Covered:  src/components/admin/to-fix/to-fix-workspace.test.tsx, src/app/(app)/admin/to-fix/mappers.test.ts, workers/brain/test/fix-outcomes.test.ts

To fix: check for documents that disagree
  Path:     /admin/to-fix, page header
  Selector: button "Check documents" ("Checking documents" while it runs), alert dialog "Check for disagreements", status line beside the button
  Expected: asks first, says it spends model usage and takes a few minutes. The check runs in the background, so the page can be left; To fix refreshes itself while one runs. It compares every passage this admin can read with its nearest ones in other documents, and never a private document (decision 0019). Two passages it already compared are compared again only when one of their documents changes, or when a reply about them couldn't be read. The line then says "Checked today", that some passages couldn't be compared, or that the last check didn't finish. One library check runs at a time, five a UTC day for the workspace; a refusal shows beside the button. The demo has no button.
  Covered:  src/components/admin/to-fix/check-documents-button.test.tsx, src/app/(app)/admin/to-fix/mappers.test.ts,
            workers/ingestion/test/conflict-scan.test.ts, workers/brain/test/admin-conflicts.test.ts, src/lib/conflicts/conflicts.test.ts

To fix: settle two documents that disagree
  Path:     /admin/to-fix, a "Documents disagree" row; /admin/sources, under a ready draft
  Selector: button "Compare: <what differs>", dialog "These documents disagree" (a region per document, buttons "Fix this one: <title>", "Not a conflict" and "Cancel")
  Expected: both passages show side by side with the words that clash marked, each with its section and Effective date. A passage reads as it does in the reader: bold, lists, tables and https links, with no Markdown marks, and HTML shows as words. A passage cut mid-bold or mid-table can still show a stray mark. Where the clashing words can't be marked that way (a code block, a line of HTML), or the renderer doesn't load, that passage shows as written with the words marked. A row shows only when the admin can read both documents; nothing hints at any other.
            Fix this one opens Suggest a fix for that document, with the other passage as the evidence. The row moves to "Waiting in the draft" and is gone once the passage changed. A document the open draft already changes says "In the open draft" and has no button.
            Two separate clashes between the same two passages are two rows, each with its own marked words and Compare window. The same clash seen in two overlapping passages, or worded differently by a later check, is one row.
            Not a conflict puts the two passages aside for every admin until either changes, with every clash between them and one audit row.
  Covered:  src/components/admin/to-fix/conflict-dialog.test.tsx, src/components/admin/to-fix/conflict-dialog.load-failure.test.tsx, src/components/admin/to-fix/to-fix-workspace.test.tsx, src/components/admin/sources/draft-check.test.tsx, workers/brain/test/admin-conflicts.test.ts, workers/ingestion/test/conflict-scan.test.ts

To fix: people hear when their fix is live
  Path:     /admin/sources (promote or discard the draft), then Library, Your requests, as the person who asked
  Selector: tab "Your requests", button "Ask again: ..."
  Expected: promoting a draft that holds an answer, a fix or a corrected file from To fix, or a document a question was marked as fixed by, tells each person the question affects (asked it, requested it or voted its answer down) who can read the new document: Answered in Your requests, in their own words, with the dot, and Ask again. It never names the document.
            Someone who only asked it about a file of their own isn't told either, unless they sent a request, and their row stays.
            Someone who can't read it isn't told, and their question goes back to being a problem to fix. So does the whole question when the draft is discarded or its file failed. Someone who asked again after it went live and got no answer or only a part, or voted the answer down, isn't told, even when that happens while others are being told, and an outcome given since they asked stands. If telling them fails, the promotion still stands and the 5-minute upkeep finishes it.
            A document that was synced, or added from the row's menu or straight from Sources, is tied to the question with Mark as fixed.
  Covered:  workers/brain/test/fix-outcomes.test.ts

To fix: close a question without a document
  Path:     /admin/to-fix, a question row's menu
  Selector: button "More for: <question>", menu items "Resolve request" and "Dismiss", dialog "Resolve request" (buttons "Decline request" and "Mark answered")
  Expected: a question someone sent a request for is resolved: the window shows each different wording, each earlier question it was asked after (for a question asked again with Retry or Ask again, the one before the original) and how many people sent a request, and warns while a draft is open that its documents aren't live yet. There's no note to write: the people who asked may read different documents, so each sees only Answered or Declined. Brain resolves exactly the requests that were on screen and still open, never by their text, with one audit row in the same batch. Someone who asked since stays open. If another admin got there first, their outcome stands and the page says so.
            A question nobody sent a request for is dismissed at once, and nobody is told. Either way it comes back only when someone asks it again.
  Covered:  src/components/admin/to-fix/to-fix-workspace.test.tsx, workers/brain/test/document-request-outcomes.test.ts,
            workers/brain/test/admin-to-fix.test.ts, workers/brain/test/demo-mode.test.ts
