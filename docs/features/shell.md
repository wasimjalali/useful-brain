# Shell and navigation

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Shell: open the workspace
  Path:     / (routes by identity mode: loopback to the workspace, session to /login without a cookie, public hosts to /open)
  Selector: complementary "Workspace", link "New chat", navigation "Primary"
  Expected: the rail lists recent chats, Library and, for admins, the admin pages; members land in chat, an admin with no ready corpus lands in Sources.
            Desktop only (decision 0004): the rail is the base Sidebar, docked at every width with no menu button, and
            every rail control is a native link or button in reading order. From 1200px the evidence panel is a second
            stage beside the page; narrower, it's a right sheet (the base Sheet) that takes focus and closes on Escape.
  Covered:  src/components/shell/app-shell.test.tsx, src/components/shell/rail.test.tsx,
            src/app/shell-data.test.ts, src/proxy.test.ts, e2e/visual.spec.ts

Shell: fast first paint and chat switching
  Path:     open any workspace page cold, or switch chats in the rail
  Selector: the busy skeletons ([aria-busy="true"]) that the real page replaces
  Expected: the shell's skeleton (rail rows and an empty stage) goes out with the first bytes while the identity and chat list load, then the real shell streams in over it. Any other page shows a quiet skeleton, never a blank screen. A saved chat shows a thread skeleton (question, answer lines, composer dock) at once, and its conversation loads without waiting on the starter questions, which join when Brain answers.
  Covered:  src/components/chat/chat-view.test.tsx, e2e/visual.spec.ts

Shell: chats still answering
  Path:     rail, while a chat's answer runs (here or after leaving it)
  Selector: the chat's link, named "<title>, answering"
  Expected: a quiet pulsing dot on each chat whose answer is running in this tab, from the run's first step (a new chat joins the rail then) until that same turn ends, even after the person leaves the chat. Only the turn that set the dot clears it.
  Covered:  src/components/shell/rail.test.tsx, src/components/chat/use-chat-turn.test.tsx

Shell: shortcuts and layers
  Path:     anywhere in the workspace
  Selector: dialog "Search", dialog "Evidence"
  Expected: Cmd+K opens search from anywhere, a text field included, and closes it again. Cmd+N starts a chat from
            the composer but not from other text fields. Ctrl replaces Cmd off the Mac; both work on a non-Latin
            keyboard layout and act once for a held key. Neither opens while a dialog or sheet is open. Escape closes
            the top layer first (search, then the side panel), and closing search gives focus back to what opened it.
  Covered:  src/components/shell/app-shell.test.tsx, src/components/shell/shortcuts.test.tsx,
            e2e/workspace-member-flows.spec.ts

Shell: delete a chat from the rail
  Path:     rail, chat row menu
  Selector: button "Delete chat: <title>"
  Expected: the chat leaves the rail and its page; a failed delete keeps the chat and shows the error.
  Covered:  src/components/shell/app-shell.test.tsx, e2e/workspace-member-flows.spec.ts

Shell: legacy URLs
  Path:     /knowledge, /knowledge/new, /evaluations, /settings
  Expected: each redirects to its current page (Sources, upload, Evals, the settings dialog over chat).
  Covered:  src/app/redirects.test.ts

Shell: design check
  Path:     /design-check (internal)
  Expected: a gallery of the UI primitives in every state, for visual checks, including StatusLabel, a Segmented
            with a disabled option, an alert without an action, a still Settings panel and an Activity trace. The
            src/ui primitives are thin wrappers over ui-base parts (Button, Field, ToggleGroup, Tabs, Toggle, Badge,
            Alert, Dialog, ScrollArea, Empty). EmptyState (src/ui/empty-state.tsx) is the one empty-state look.
  Covered:  src/ui/buttons.test.tsx, src/ui/controls.test.tsx, src/ui/feedback.test.tsx, src/ui/dialog.test.tsx, e2e/visual.spec.ts
