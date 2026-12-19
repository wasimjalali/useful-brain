# Search (Cmd+K)

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Search: open, browse and filter
  Path:     Cmd+K anywhere, the rail's Search button
  Selector: dialog "Search", role "combobox", role "tablist", role "listbox"
  Expected: before typing, All lists Actions (New chat, Settings, the theme switch), Pages (Library, plus the admin
            pages for an admin, also found by other words such as "upload" for Sources) and the 3 newest chats.
            All, Chats, Documents and Pages tabs move with Tab and Shift+Tab while focus stays in the field, and a
            status line says the tab. Each tab says what it lacks ("No chats match", "Type to search your documents").
            Arrows move, Enter opens, Cmd+Enter asks about a document, Escape or Cmd+K closes and focus goes back to
            what opened search. A key that ends an IME composition is left to it. Built on the base Command parts
            (cmdk) with its filter off.
  Covered:  src/components/search/search-dialog.test.tsx, src/components/search/search-host.test.tsx,
            src/components/search/palette-view.test.ts, e2e/visual.spec.ts

Search: find chats and documents
  Path:     Cmd+K, type
  Selector: dialog "Search", role "option"
  Expected: documents match on their body text as well as title and headings, any word counting, each matched as
            a prefix; more of the words ranks higher, then a title hit, then headings, then BM25 over the matching
            passages. One row per document, with the section and a snippet of its best passage, the words marked; a
            snippet starts on a word boundary at most 40 characters before the match (inside a longer unspaced run, 40 before) and
            reads a Markdown table as plain text: each body cell as `Header: value`, cells joined by commas and rows by
            semicolons, empty cells skipped and the delimiter row dropped; an escaped `\|` shows as a pipe, and rows whose
            header is outside the passage read as bare cells.
            Chats need every word, in any order, across the title and the messages, and show the matching message.
            Up to 8 of each; identical chat titles collapse. Chat titles match on the first keystroke from the rail's
            list, then the server's hits merge in. The last results stay on screen while the next query loads
            ("Searching" only when nothing has loaded yet), and a newer keystroke cancels the older request. A
            failure shows as an alert. Only readable documents of the active generation are searched, with the ACL
            in SQL, so a denied document, its snippet and its count never reach the page; no model runs per keystroke.
            The field stops at 200 characters, the most the search accepts.
  Covered:  workers/brain/test/search.test.ts, workers/brain/test/library.test.ts, src/lib/search/match.test.ts,
            src/app/api/search/route.test.ts, src/components/search/search-host.test.tsx,
            src/components/search/search-dialog.test.tsx,
            e2e/workspace-member-flows.spec.ts
