# Library

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Library: browse readable documents
  Path:     /library
  Selector: label "Search titles and sections", department filter buttons ("All", "HR", ...)
  Expected: only documents the person can read, grouped by department, filtered as they type; the count matches the readable count.
  Covered:  src/components/library/library-client.test.tsx, src/components/library/library-body.test.tsx,
            src/lib/library/mappers.test.ts, workers/brain/test/library.test.ts,
            workers/brain/test/document-catalog.test.ts

Library: request a document
  Selector: button "Request this document"
  Expected: the request is recorded once and the button shows Requested.
  Covered:  src/components/library/library-client.test.tsx
