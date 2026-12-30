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
            The dialog and its scrim cover the whole window, rail included. Once typed, the footer counts every result
            the list shows, whatever its kind ("12 results").
            Each row shows its kind as an icon in a small tile (action, page, chat, document). Beside the list a preview
            (region "Preview") shows the active row larger: a document's matched section under its name and the whole
            matched passage as Markdown (a table stays a table), every match marked and scrolled to the first one when
            it's further down, the buttons staying in reach under it. The passage came with the results, so moving
            between rows asks the server for nothing. Its buttons are "Open at this section" and "Ask about this" (a match before the first heading shows
            the name under "Document", with "Open document"); a chat's matching message with "Open chat"; what a page or an action is for with its button. Enter
            and a document row's click open the reader at the matched section (/chat?doc=<id>&section=<heading>).
            A row is always active while the list shows any: when new results drop the active row, the first row takes
            over, with its preview, and Enter opens it. The field names the active row to a screen reader at once, the
            preselected first row included.
            Under 768px it opens from the menu. The list has the whole window, with no preview or key hints: a tap opens
            a result (Ask about this is in the reader's header). A Close button takes the place of the esc hint.
  Covered:  src/components/search/search-dialog.test.tsx, src/components/search/search-host.test.tsx,
            src/components/search/palette-view.test.ts, src/components/chat/chat-view.test.tsx, e2e/workspace-phone.spec.ts, e2e/visual.spec.ts

Search: find chats and documents
  Path:     Cmd+K, type
  Selector: dialog "Search", role "option"
  Expected: once typed, All lists Documents, then Chats, Pages and Actions, so Enter opens the best document.
            Until the person moves through the list, the first row stays the active one as results arrive.
            Everyday question words ("can", "has", "each", "how many", "who") are ignored unless the query is only
            those, and so are contraction endings ("what's"), so a whole question ranks like its few real words.
            Documents match on their body text as well as title and headings, any word counting, each matched as
            a prefix; more of the words ranks higher, then a title hit, then headings, then BM25 over the matching
            passages. One row per document, with the section and a snippet of its best passage, the words marked; a
            snippet starts on a word boundary at most 40 characters before the match (inside a longer unspaced run, 40 before) and
            reads a Markdown table as plain text: each body cell as `Header: value`, cells joined by commas and rows by
            semicolons, empty cells skipped and the delimiter row dropped; an escaped `\|` shows as a pipe, and rows whose
            header is outside the passage read as bare cells. It shows no bold, code, heading, list or link marks, and list items are kept apart with " · ". What's inside code shows as written.
            Chats need every word, in any order, across the title and the messages, and show the matching message
            without citation numbers, bold, code, heading, list or link marks (documents keep their bracket numbers). A chat whose newest answer was a
            refusal ranks under the chats that got one, and never stands for an answered chat with the same title.
            Up to 8 of each; identical chat titles collapse. Chat titles match on the first keystroke from the rail's
            list, then the server's hits merge in. The last results stay on screen while the next query loads
            ("Searching" only when nothing has loaded yet), and a newer keystroke cancels the older request. A
            failure shows as an alert. Only readable documents of the active generation are searched, with the ACL
            in SQL, so a denied document, its snippet, its passage and its count never reach the page; no model runs per keystroke.
            The field stops at 200 characters, the most the search accepts. A word the index matched by its stem alone
            ("runs" finding "running") is marked whole.
  Covered:  workers/brain/test/search.test.ts, workers/brain/test/library.test.ts, src/lib/search/match.test.ts,
            src/app/api/search/route.test.ts, src/components/search/search-host.test.tsx,
            src/components/search/search-dialog.test.tsx,
            e2e/workspace-member-flows.spec.ts

Search: a typo still finds its documents
  Path:     Cmd+K, type "expence" (finds nothing as typed), or "parentel leave" ("leave" finds something)
  Selector: dialog "Search", text "Showing results for", button "Search exact words", text "Did you mean"
  Expected: when the typed words find no document and no chat, and one looks like a typo, the closest word the person's
            documents use is searched instead and one line says so: "Showing results for expense", with Search exact
            words. When they find something, those results stay as they are, with "Did you mean parental leave?" above
            them; choosing it searches those words. Shift+Enter does either from the field. The line shows on every tab
            but Pages, which matches the words as typed, and a screen reader hears it. A search that names a page or an
            action gets no line.
            A typo is a word no readable document holds. Never one: a word under 5 letters, a number, a code (P1,
            BW-PL-2027), a contraction, an everyday word, a word in all capitals (SCORM), a word capitalised after the
            first (a name), a word in a script other than Latin, Greek or Cyrillic, or a last word that may still be
            half typed ("departme", "expenc"). A correction keeps the first letter and is one edit away, two from 8
            letters. A real word the documents lack can still look like a typo of one they hold.
            Suggestions come only from the text, titles and headings of documents the person can read in the active
            generation, with the ACL in SQL, so a word in a document they can't read is never suggested and changes
            nothing in the answer. One correction reads at most 1,000 passages, 500 documents' titles and headings, and
            2,000 distinct words; in a larger corpus a word past those is neither suggested nor recognised as half
            typed. A search with no possible typo runs no extra query; no model runs.
  Covered:  workers/brain/test/search-typos.test.ts, src/lib/search/typos.test.ts,
            src/components/search/search-host.test.tsx, src/components/search/search-dialog.test.tsx,
            src/app/api/search/route.test.ts, e2e/visual.spec.ts
