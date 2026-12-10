# Shell and navigation

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Shell: open the workspace
  Path:     / (routes by identity mode: loopback to the workspace, session to /login without a cookie, public hosts to /open)
  Selector: link "New chat", button "Open navigation" (phone), dialog "Navigation"
  Expected: the rail lists recent chats, Library and, for admins, the admin pages; members land in chat, an admin with no ready corpus lands in Sources.
  Covered:  src/components/shell/app-shell.test.tsx, src/components/shell/rail.test.tsx,
            src/app/shell-data.test.ts, src/proxy.test.ts

Shell: delete a chat from the rail
  Path:     rail, chat row menu
  Selector: button "Delete chat: <title>"
  Expected: the chat leaves the rail and its page; a failed delete keeps the chat and shows the error.
  Covered:  src/components/shell/app-shell.test.tsx

Shell: legacy URLs
  Path:     /knowledge, /knowledge/new, /evaluations, /settings
  Expected: each redirects to its current page (Sources, upload, Evals, the settings dialog over chat).
  Covered:  src/app/redirects.test.ts

Shell: design check
  Path:     /design-check (internal)
  Expected: a gallery of the UI primitives in every state, for visual checks. The src/ui primitives are thin
            wrappers over ui-base parts (Button, Field, ToggleGroup, Tabs, Toggle, Badge, Alert, Dialog, ScrollArea).
  Covered:  src/ui/buttons.test.tsx, src/ui/controls.test.tsx, src/ui/feedback.test.tsx, src/ui/dialog.test.tsx
