# Library

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Library: browse readable documents
  Path:     /library
  Selector: label "Search titles and sections", radio group "Filter by department" ("All", "HR", ...), table "Documents" (columns "Document", "Who can read", "Effective"; each row's title is its button)
  Expected: only documents the person can read, one line each (the title, who can read it and the effective date, right-aligned) in proportional columns that start on the page's left edge, filtered by department and as they type. The effective date is the catalog's, read by the same ACL'd query as the list: a seeded document's own date, the date an upload was given, "Not set" for one given none and for a GitHub-synced file (it carries none). The table follows its own width, not the window's: beside the docked reader (under 42rem of table) Who can read leaves and the title takes its room. A title too long for its column shows whole in a hint on hover; the count matches the readable count. The department chips are one radio group: arrows move to a chip and pick it (the radio pattern), a click picks one, and the picked chip stays picked. A hovered chip's count keeps at least 4.5:1.
  Covered:  src/components/library/library-client.test.tsx, src/components/library/library-body.test.tsx,
            src/lib/library/mappers.test.ts, workers/brain/test/library.test.ts,
            workers/brain/test/document-catalog.test.ts, workers/ingestion/test/workflow.test.ts,
            workers/ingestion/test/connector-sync.test.ts, e2e/workspace-member-flows.spec.ts, e2e/visual.spec.ts

Library: read a document
  Path:     /library?doc=<document id>
  Selector: a row's title button, complementary "Document"
  Expected: a row opens its document in the reader beside the list (the shared document panel, as on Sources, with Copy link because the URL reopens it; the same reader as in chat: Contents list, resizable, Expand from 1200px with the details and Ask about this, admins' Index; below 1200px the reader is a sheet without Expand, so Ask about this is reached from Search there); the open row is marked and the URL names the document, so a reload or a copied link opens it again, and the rail's Library link (a bare /library) closes it. Close or Escape takes it away and out of the URL, and focus goes back to the row that opened it (the last row picked, when several were). A document that can't be loaded says so in the reader.
  Covered:  src/components/library/library-client.test.tsx, src/components/library/library-body.test.tsx,
            src/components/chat/evidence/document-panel.test.tsx,
            e2e/workspace-member-flows.spec.ts, e2e/visual.spec.ts

Library: no match
  Selector: label "Search titles and sections"
  Expected: a query nothing readable matches shows the shared empty state with the query, why it may be missing, Request this document and Clear search. A person with nothing readable sees "No documents you can read yet".
  Covered:  src/components/library/library-body.test.tsx

Library: request a document
  Selector: button "Request this document"
  Expected: the request is recorded once and the button shows Requested.
  Covered:  src/components/library/library-client.test.tsx
