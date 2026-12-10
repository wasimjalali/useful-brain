# Search (Cmd+K)

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Search: jump to a chat or document
  Path:     Cmd+K anywhere
  Selector: dialog "Search", role "combobox", role "listbox"
  Expected: results group chats (identical titles collapse) and readable documents; arrows move, Enter opens, Cmd+Enter asks about a document, Escape closes and focus goes back to what opened search; no results says so in the shared empty state, announced as it changes. Built on the base Command parts (cmdk) with its filter off: the server ranks the results.
  Covered:  src/components/search/search-dialog.test.tsx, src/components/search/search-host.test.tsx,
            src/lib/chat/groups.test.ts, workers/brain/test/search.test.ts,
            e2e/workspace-member-flows.spec.ts, e2e/visual.spec.ts
