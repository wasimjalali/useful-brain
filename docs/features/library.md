# Library

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Library: browse readable documents
  Path:     /library
  Selector: label "Search titles and sections", radio group "Filter by department" ("All", "HR", ...), table "Documents"
  Expected: only documents the person can read, grouped by department, filtered as they type; the count matches the readable count. The department chips are one radio group: arrows move between them, Space, Enter or a click picks one, and the picked chip stays picked.
  Covered:  src/components/library/library-client.test.tsx, src/components/library/library-body.test.tsx,
            src/lib/library/mappers.test.ts, workers/brain/test/library.test.ts,
            workers/brain/test/document-catalog.test.ts, e2e/workspace-member-flows.spec.ts

Library: request a document
  Selector: button "Request this document"
  Expected: the request is recorded once and the button shows Requested.
  Covered:  src/components/library/library-client.test.tsx
