# Library

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Library: browse readable documents
  Path:     /library
  Selector: tab "Documents", label "Search documents", radio group "Filter by department" ("All", "HR", ...), table "Documents" (columns "Document", "Who can read", "Effective"; each row's title is its button; the Document and Effective headers are sort buttons)
  Expected: only documents the person can read, one line each (the title, who can read it and the effective date, right-aligned) in proportional columns that start on the page's left edge, filtered by department and as they type, and in the chosen order.
            With no documents to read, the page says so: a member that their admin adds them, an admin how to add some, or, when documents are live, that none are shared with them and Sources changes that; both with "Open Sources".
            Titles and headings match at once as typed. From two characters, documents that hold every searched word inside (the same index and everyday-word rules as Cmd+K, with no typo correction and no eight-result stop) join them when the server answers, each with one quiet line saying why (the section and passage); opening one lands on that section.
            While a search is on, the best match comes first (Cmd+K's ranking, title matches included) and no header shows an arrow; a header click sorts the search by that column, and clearing the search brings back the order picked before. Until the first answer the title matches stand in that order; a focused row keeps its focus when it moves. The server only narrows the list the page holds, and only the first 200 characters are searched. If that search fails, the title matches stay and the page says so with Retry, or Sign in when the session ended. A screen reader hears the count once it settles. Documents are by title A to Z by default; the Document header flips between A to Z and Z to A, and the Effective header sorts newest first then oldest first, with "Not set" always last. The active column says its order with aria-sort and a small arrow that leaves the labels in place, and the order stays through filtering and searching without going in the URL.
            The effective date is the catalog's, read by the same ACL'd query as the list: a seeded document's own date, the date an upload was given, "Not set" for one given none and for a GitHub-synced file (it carries none).
            The table follows its own width, not the window's: beside the docked reader (under 42rem of table) Who can read leaves and the title takes its room. A title too long for its column shows whole in a hint on hover; the count matches the readable count. The department chips are one radio group: arrows move to a chip and pick it (the radio pattern), a click picks one, and the picked chip stays picked. A hovered chip's count keeps at least 4.5:1.
            On a phone the page has smaller margins and the table shows the title and the effective date.
  Covered:  src/app/company-install.test.tsx, src/components/library/library-client.test.tsx, src/components/library/library-body.test.tsx,
            src/lib/library/mappers.test.ts, workers/brain/test/library.test.ts, workers/brain/test/search-library.test.ts,
            workers/brain/test/document-catalog.test.ts, workers/ingestion/test/workflow.test.ts,
            workers/ingestion/test/connector-sync.test.ts, e2e/workspace-member-flows.spec.ts, e2e/workspace-phone.spec.ts, e2e/visual.spec.ts

Library: read a document
  Path:     /library?doc=<document id>
  Selector: a row's title button, complementary "Document"
  Expected: a row opens its document in the reader beside the list (the shared document panel, as on Sources, with Copy link because the URL reopens it; the same reader as in chat: Contents list, resizable, Expand from 1200px with the details and Ask about this, admins' Index; below 1200px the reader is a sheet without Expand, with Ask about this in its header); the open row is marked and the URL names the document, so a reload or a copied link opens it again, and the rail's Library link (a bare /library) closes it. The reader's code loads late and warms when idle, so the list's first load stays light and an open still feels instant; a full load with ?doc= opens it once the page has hydrated. Close or Escape takes it away and out of the URL, and focus goes back to the row that opened it (the last row picked, when several were, including when a ?doc= link opened it). A document that can't be loaded says so in the reader.
  Covered:  src/components/library/library-client.test.tsx, src/components/library/library-body.test.tsx,
            src/components/chat/evidence/document-panel.test.tsx, src/components/chat/evidence/document-reader.test.tsx,
            e2e/workspace-member-flows.spec.ts, e2e/visual.spec.ts

Library: no match
  Selector: label "Search documents"
  Expected: while the server is still looking and no title matches, the page says "Searching inside documents…", never "nothing found". A query nothing readable matches, by title or inside, shows the shared empty state with the query, why it may be missing, Request this document and Clear search. A person with nothing readable sees "No documents you can read yet".
  Covered:  src/components/library/library-body.test.tsx

Library: request a document
  Selector: button "Request this document"
  Expected: the request is recorded once, in the person's own words, and the button shows Requested. An admin sees it in To fix, and it joins Your requests at once. Asking for one that was already resolved opens it again; asking for an open one again only moves its day to today. A person can have 50 of these open at a time; resolved ones don't count.
  Covered:  src/components/library/library-client.test.tsx, workers/brain/test/chat-document-request-text.test.ts

Library: your requests
  Path:     /library?view=requests
  Selector: tab "Your requests", list "Your requests", button "Ask again: ..."
  Expected: the person's own requests only (the newest 100), from chat and the Library, in their own words, the latest news first: open, answered or declined, with its day. The outcome is fixed copy and never names a document, because the person may not be allowed to read it.
            Ask again (on a resolved one) puts the question in a new chat's field, replacing an unsent draft there; once answered, it searches every document the person can read, because the answer may be in a new one. A declined one asked about a single document opens a new chat about that document (also once its chat is deleted; requests whose chat was deleted before this was stored search every document). If the person can't read that document any more, the question comes back without it, as a new one about every document. If that couldn't be checked, it says so and asks nothing. A follow-up goes back to the chat it was asked in, because on its own it can't be answered. Sent unchanged there, it's read against the turns that stood before it when it was first asked, as the chat's own Ask again is: once answered it searches every document the person can read, a declined one stays on its document. Edited, it's a new question read against the newest turns.
            When a fix an admin wrote from To fix goes live, everyone it affects who can read the new document gets Answered here, also someone who only asked in chat or voted the answer down. A request outlives its chat, until it's as old as [how long chats are kept](settings.md) says. One stored before wordings were kept shows in lowercase.
            An outcome not seen yet puts a quiet dot on the rail's Library item and on the tab; both go once Your requests is shown, and only a newer outcome brings them back. The rail learns of an outcome with the shell's own read, so on a full load or a page refresh, not live. While [chats are kept for a set time](settings.md), a line says so ("Requests are deleted 6 months after they were asked, answered or declined."), and an emptied list says "No requests here now". Without a rule, none yet is an empty state; a list that couldn't load says so with Retry and leaves Documents working.
            On a phone the question shows in full, with its status and Ask again under it.
  Covered:  e2e/workspace-phone.spec.ts, src/components/library/library-client.test.tsx, src/components/library/library-switch.test.tsx, src/components/chat/chat-revisit.test.tsx,
            workers/brain/test/document-request-outcomes.test.ts, workers/brain/test/fix-outcomes.test.ts
