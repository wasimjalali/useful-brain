# Search (Cmd+K)

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Search: jump to a chat or document
  Path:     Cmd+K anywhere
  Selector: dialog "Search", role "combobox", role "listbox"
  Expected: results group chats (identical titles collapse) and readable documents; arrows move, Enter opens, Cmd+Enter asks about a document, Escape closes; no results says so.
  Covered:  src/components/search/search-dialog.test.tsx, src/components/search/search-host.test.tsx,
            src/lib/chat/groups.test.ts, workers/brain/test/search.test.ts
