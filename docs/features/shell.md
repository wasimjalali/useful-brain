# Shell and navigation

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Shell: open the workspace
  Path:     / (routes by identity mode: loopback to the workspace, session to /login without a cookie)
  Selector: complementary "Workspace", link "New chat", navigation "Primary"
  Expected: the rail lists recent chats, Library and, for admins, the admin pages, under the workspace's product name (the two-pages mark with the name in the serif wordmark); a dot on Library means a request of theirs was answered or declined ([Library](library.md)); members land in chat, an admin with no ready corpus lands in Sources.
            When an admin set how long chats are kept, a line under the chats says so ([Settings](settings.md)). Until the company has a name, an admin's rail ends its admin pages with "Name your company", which opens Settings on Workspace and goes once a name is saved. Members never see it. Evals is in the rail and in Search only where our made-up company is ([Evals](admin-evals.md)).
            Chats are grouped Today, Previous 7 days and Older by the viewer's calendar day. The server renders in UTC,
            so its HTML and the hydration over it group by the UTC day, then the rail regroups by the local one: a full
            load doesn't fail hydration when the two days differ (just after local midnight east of UTC, say). On either
            side of UTC, a header can change just after load when the two days differ. A render a few seconds either side of UTC midnight
            can still differ.
            The rail is drawn as the base Sidebar (rail-parts.tsx), docked from 768px with no menu button (narrower: the next entry), and
            every rail control is a native link or button in reading order. From 1200px the side panel (evidence or a
            document) is a second stage beside the page, 560px wide to start; its grip (separator "Resize panel") resizes
            it by pointer or by the arrow keys (Left widens, Right narrows, 24px a press) between 380px and 900px, never
            past 62% of the space beside the rail nor so wide that the page beside it drops under 400px. Expanded, it takes the page's place up to the rail and the page is
            hidden and inert, with a 320 ms move each way (none with reduced motion). Narrower, it's a right sheet (the
            base Sheet) that takes focus and closes on Escape. Closing the panel while focus is inside it (Close or
            Escape) puts focus back on the control that opened it.
            A chat name too long for its row fades out at the row's end, with no "...". While the row's menu button shows
            (hover, keyboard focus in the row, menu open), the name ends before the button, and so does an answering
            chat's dot. A name that fits doesn't fade or move, the row keeps its height, and a screen reader gets the
            whole name. The open chat's row keeps its edge and shows the focus ring over it,
            and the list leaves room for the ring, so no side of it is cut. A new chat is named
            at once exactly as it's stored (a long first question: its first 59 characters and "…", faded like any
            other), so a reload doesn't change it.
            A crash inside the evidence panel, search or Settings closes that overlay with a toast and leaves the page
            working; so does a failed load of search's or Settings' code, and the next open loads it again. A crash
            anywhere else shows a short "Something went wrong" page with Reload, never the raw error.
  Covered:  src/app/company-install.test.tsx, src/app/page.test.tsx, src/components/shell/app-shell.test.tsx, src/components/shell/rail.test.tsx, src/components/shell/rail-parts.test.tsx, src/lib/chat/groups.test.ts, src/components/shell/panel-grip.test.ts,
            src/components/shell/lazy-overlays.test.tsx, src/app/shell-data.test.ts, src/proxy.test.ts, src/app/error.test.tsx, src/components/chat/chat-view.test.tsx, src/components/chat/evidence/document-panel.test.tsx, src/components/library/library-client.test.tsx,
            e2e/workspace-member-flows.spec.ts, e2e/visual.spec.ts

Shell: the account menu
  Path:     the row with the person's name at the foot of the rail
  Selector: button "Account menu, <name>, <Admin or department>", menu of the same name, menu items "Settings", "Your requests", "Connected apps", "Invite people" and "Sign out", group "Theme" with "Light", "Dark" and "System"
  Expected: the whole row is one button. The menu opens above it, as wide as the row, with who they are and their email. Settings opens on General. Your requests opens that view of the Library, with a dot while an answer is new. Connected apps opens Settings, Account, at the person's own, and names the one app they connected or counts them ("2 apps"). It's there only while an admin has Claude and ChatGPT on.
            Invite people opens People with the invite window up (`/admin/people?invite=1`), for admins only and not on the demo, which refuses invites. Theme is the same setting as in Settings, General, and picking one leaves the menu open. Sign out does what Settings' does: chats still offering Undo are deleted first, and a failure says so in a toast.
            Brain's `/shell` says which apps and whether invites work, so opening the menu asks for nothing. An app connected in Claude or ChatGPT shows with the next page load or refresh.
            Up and Down go through every item, Left and Right between the themes, Enter and Space pick. Closing it, or a window it opened, gives focus back to the row. Its code loads right after the page; if that fails, a toast says the menu couldn't be opened. Long names and emails end in an ellipsis. View as changes nothing in it.
            On a phone each item is 44px high, and going anywhere closes the rail's sheet too.
  Covered:  src/components/shell/account-row.test.tsx, src/components/shell/app-shell.test.tsx, src/components/shell/rail.test.tsx,
            src/app/shell-data.test.ts, workers/brain/test/shell.test.ts, workers/brain/test/connected-apps.test.ts, workers/brain/test/demo-mode.test.ts,
            e2e/workspace-member-flows.spec.ts, e2e/workspace-phone.spec.ts, e2e/visual.spec.ts

Shell: the menu on a phone
  Path:     any workspace page under 768px wide (decision 0027)
  Selector: button "Open menu", dialog "Menu" (holds complementary "Workspace"), button "Close"
  Expected: the rail isn't beside the page. A bar over it has the menu button and the product's name, from the first
            paint, and the page has the whole width. The button opens the same rail as a left sheet, admin pages
            included, with rows 44px high, no shortcut hints and each chat's menu button always shown. Focus stays in
            the sheet. Escape, a tap beside it or Close closes it and gives focus back to the button; so does picking a
            page or a chat, New chat, or the browser's Back. Search and Settings close it and open in its place, and
            closing them gives focus to the button. Deleting or renaming a chat keeps it open, and so do Undo and
            Escape in the name field, unless the open chat was deleted. A delete or rename that fails says so in a toast,
            also with the menu closed. On a short screen the whole menu scrolls between the name and the account row, which stay. Widening the window to 768px docks the rail again.
            A field's text is 16px there, on every page, sign-in too, so Safari on iOS doesn't zoom into it. Admin pages open but aren't laid out
            for a phone.
  Covered:  src/components/shell/app-shell.test.tsx, e2e/workspace-phone.spec.ts

Shell: fast first paint and instant switching
  Path:     open any workspace page cold, or switch pages and chats in the rail
  Selector: the rail's links; the busy skeletons ([aria-busy="true"]) on a full page load or a slow switch
  Expected: the first bytes wait up to 300 ms for the identity and chat list, so the real shell usually paints first. A slower load sends the shell's skeleton (rail rows and an empty stage), then the real shell streams in over it. Its page shows a quiet skeleton (a thread for a saved chat), never a blank screen. A saved chat loads without waiting on the starter questions, which join when Brain answers.
            Switching never paints a loading state on the way: the rail marks the clicked row at once, the page being left stays whole until the next one is ready, and only a switch slower than 400 ms shows the next page's skeleton. A switch that only changes the address's filters or period never does: the page stays. There's no fade in or out. A link loads its page once the pointer or focus rests on it for 60 ms, or when pressed.
            Opening Settings while a page is on its way doesn't cancel that page: Settings opens over it once it's here.
            New chat blanks the open chat at once, before its own page arrives. Leaving it before then (the browser's
            Back, the chat's row or Undo) shows that chat again. So does Back or Forward to a chat started in this tab,
            whose history entry still holds the blank page: it paints what the tab last showed, reads it again and reattaches a
            running turn. One this tab no longer remembers shows the loading chat, then the chat or why it couldn't load.
            Going back to a page visited in the last minute, or a chat visited in the last 30, paints what this tab last showed without asking the server. A chat is then read again behind the paint and settles on what's stored: an answer that finished elsewhere joins, a running turn reattaches, and a refusal (deleted, or no longer yours) replaces it. If that read fails, a toast says so. Another page is read again behind the paint after this tab changed something it can show (a question, a vote, a request, an approval, a draft, a setting), or when its copy was prefetched over 30 seconds ago.
            What the tab remembers goes when the person signs in or out (both load a new document), when their access changes, and when View as starts or ends. A deleted chat never paints again unless it's restored, and View as is never remembered.
            The whole shell (identity, chats, workspace names and, for admins, the corpus status without its inventory) is one Brain call with one sign-in check, shared by the layout, the tab title, the admin gate and the home redirect. Every page-load route takes at most 3 sequential database round trips (opening a chat with citations 4), whatever the workspace's size: People takes the same number for 10 people or 200.
  Covered:  src/components/shell/page-switch.test.tsx, src/components/shell/page-freshness.test.ts, src/components/shell/nav-link.test.tsx,
            src/components/chat/chat-revisit.test.tsx, src/app/api/conversations/[id]/route.test.ts, next.config.test.ts,
            e2e/workspace-member-flows.spec.ts, e2e/visual.spec.ts, src/app/shell-data.test.ts, src/app/(app)/layout.test.tsx,
            workers/brain/test/shell.test.ts, workers/brain/test/page-round-trips.test.ts

Shell: chats still answering
  Path:     rail, while a chat's answer runs (here or after leaving it)
  Selector: the chat's link, named "<title>, answering"
  Expected: a quiet pulsing dot on each chat whose answer is running, from the run's first step (a new chat joins the rail then) until that same turn is answered, fails or is stopped, even after the person leaves the chat. A new chat left before its first step shows no dot: it joins the rail when its answer or stored failure arrives, or at the next load of the chat list. If the connection to an answer is lost, its dot stays when a step had already arrived; otherwise it goes until the chat list is loaded again, also when the chat was left before the send failed. Only the turn that set the dot clears it. A first step that arrives after the answer sets none.
            A reload, or a tab opened later, shows the dot on every listed chat still answering, open or not. A tab that was already open learns of an answer started in another tab the next time it loads the chat list. View as adds none. If an answer's end never reaches the tab, switching to its chat clears the dot. A run that died shows no dot in a tab loaded over 10 minutes after it started; in a tab following it in the background, the dot goes at most 10 minutes after it began following, and with its chat open, 10 minutes after the answer started. A second question refused as busy leaves the running one's dot on, in its open chat and after a reload.
  Covered:  src/components/shell/rail.test.tsx, src/components/chat/use-chat-turn.test.tsx, src/components/chat/answering-store.test.tsx,
            src/components/chat/chat-revisit.test.tsx,
            src/app/(app)/layout.test.tsx, workers/brain/test/turn-events.test.ts, e2e/visual.spec.ts

Shell: shortcuts and layers
  Path:     anywhere in the workspace
  Selector: dialog "Search", dialog "Evidence"
  Expected: Cmd+K opens search from anywhere, a text field included, and closes it again. Cmd+N starts a chat from
            the composer but not from other text fields. Ctrl replaces Cmd off the Mac; both work on a non-Latin
            keyboard layout and act once for a held key. Neither opens while a dialog or sheet is open. Escape closes
            the top layer first (search, then the side panel), and closing search gives focus back to what opened it.
            If search's or Settings' code is still loading, a quiet "Loading" window opens at once in its place and
            acts the same (it holds focus, so typing can't reach the page; Escape, and Cmd+K for search, close it),
            then turns into the real one. The rail's New chat and Search rows, and Search's New chat action, show their
            shortcut as separate key caps ("⌘" "N", or "Ctrl" "N" off the Mac).
  Covered:  src/components/shell/app-shell.test.tsx, src/components/shell/shortcuts.test.tsx,
            src/components/shell/lazy-overlays.test.tsx, src/components/shell/rail.test.tsx,
            e2e/workspace-member-flows.spec.ts

Shell: a page or panel that couldn't load
  Path:     Library, a ticket, Cmd+K search, Settings, the document reader
  Selector: role "alert", button "Sign in" or "Retry"
  Expected: there's always a way on. After the session ends, the Library, search, Settings (an admin's sections and Claude and ChatGPT) and the reader (in chat, Library, Sources and To fix) offer Sign in, which comes back to the same page. Any other failure offers Retry: the Library and a ticket read the page again, search runs the same words again, the reader reads its document again. In search, Enter does it when no row would take Enter, and Shift+Enter always does, because Tab moves the tabs. A document that isn't there or can't be read, and a draft only its readers may read, say so with no button.
  Covered:  src/app/(app)/library/page.test.tsx, src/app/(app)/tickets/[id]/page.test.tsx,
            src/components/search/search-host.test.tsx, src/components/shell/settings-host.test.tsx,
            src/components/settings/connected-apps.test.tsx, src/components/chat/evidence/document-panel.test.tsx,
            src/components/chat/chat-view.test.tsx

Shell: rename a chat
  Path:     rail, a chat row's menu, Rename
  Selector: button "More for <title>", menuitem "Rename", textbox "Rename <title>"
  Expected: the name is edited in its row, all selected. Enter or leaving the field saves, Escape doesn't, and after
            either key focus is back on the row's link and stays there, however quick the rename. The new name shows at once in the rail and as the open chat's heading,
            and stays through later answers. Names are trimmed, up to 80 characters, with control characters and runs
            of space as one space; an empty or unchanged one changes nothing. Brain renames only the person's own chat
            (anyone else's, or one that isn't there, gets the same refusal). If it fails, the old name comes back and
            the rail says why. Renaming doesn't move the chat up. The menu's code loads when a row is hovered or
            focused: opened before it's here, the menu shows when it arrives, and if that fails a toast says so.
            Opened with Enter, Space or the down arrow, the menu starts on Rename.
  Covered:  src/components/shell/rail.test.tsx, src/components/shell/chat-row.test.tsx,
            src/components/shell/app-shell.test.tsx, src/lib/chat/chat-title.test.ts,
            src/app/api/conversations/[id]/route.test.ts, workers/brain/test/conversation-rename.test.ts,
            e2e/workspace-member-flows.spec.ts

Shell: delete a chat from the rail
  Path:     rail, a chat row's menu, Delete
  Selector: button "More for <title>", menuitem "Delete", role "status" (the toasts), buttons "Undo" and "Dismiss"
  Expected: the chat leaves the rail and its page at once and a "Chat deleted." toast offers Undo. Brain deletes it
            only when the toast ends (it times out after 7 seconds, not counting time the pointer or focus is on it, or
            is dismissed, or the page goes away: a reload or closing the tab ends it at once, and the request goes out
            with keepalive, so it finishes after the tab is gone; only a crash or no connection at that moment keeps
            the chat). For 15 seconds after it's sent, a reload in the same tab leaves the chat out of the rail even if
            its list was read before the delete landed. So a delete that fails after the reload leaves the chat hidden
            until the next load at least 15 seconds after it was sent. Undo puts it back where it was and reopens it if it was open. Focus moves to the next chat, or
            to New chat after the last one; if the open chat was deleted, to the new chat's question field. Cmd+Z
            (Ctrl+Z off the Mac) undoes the newest delete, from that field too while it's empty. In a field with text,
            and in any other field, it stays the field's own. After Undo focus is on the chat it brought back, unless
            it was already in a page that stays. Signing out ends every toast first, so a waiting delete still goes
            through. A failed delete puts the chat back and shows the error. The deleted chat's address says "You can't
            open this chat. It was deleted or belongs to someone else." with New chat, the same words for someone else's chat.
  Covered:  src/components/shell/app-shell.test.tsx, src/components/shell/workspace-load-error.test.tsx,
            src/app/chat-actions.test.ts, src/app/api/conversations/[id]/route.test.ts,
            e2e/workspace-member-flows.spec.ts

Shell: toasts
  Path:     anywhere in the workspace
  Selector: role "status" (a polite live region, always on the page); an error toast is its own role "alert"
  Expected: at most four, newest at the bottom, above every window and sheet. A toast with the same key replaces the
            old one in place; over four, the oldest without Undo leaves first. A pointer over a toast or focus in one
            pauses every countdown, and leaving resumes each with the time it had left. Error toasts (a crashed overlay)
            sit below the others, outside the polite region, and are read at once.
  Covered:  src/components/shell/toast-stack.test.ts, src/components/shell/app-shell.test.tsx

Shell: legacy URLs
  Path:     /knowledge, /knowledge/new, /evaluations, /settings
  Expected: each redirects to its current page (Sources, upload, Evals, the settings dialog over chat).
  Covered:  src/app/redirects.test.ts

Shell: design check
  Path:     /design-check (internal)
  Expected: a gallery of the UI primitives in every state, for visual checks, including StatusLabel, a Segmented
            with a disabled option, an alert without an action, a still Settings panel at the dialog's fixed height
            an Activity trace and the line under an answer whose sources changed. Segmented and FilterChips radio groups pick on arrow keys; a Segmented never wraps or shrinks; every src/ui table part
            states its table role (table, rowgroup, row, columnheader, cell) for Safari. The
            src/ui primitives are thin wrappers over ui-base parts (Button, Field, ToggleGroup, Tabs, Toggle, Badge,
            Alert, Dialog, ScrollArea, Empty). EmptyState (src/ui/empty-state.tsx) is the one empty-state look.
            "A file in a chat" shows every state of a person's own file over the question field, held over the chat, and gone from its question.
            /design-check/dictation is the chat composer with its mic on a scripted engine, for e2e/dictation.spec.ts. Like the gallery it answers 404 in every deployed build.
  Covered:  src/ui/buttons.test.tsx, src/ui/controls.test.tsx, src/ui/feedback.test.tsx, src/ui/dialog.test.tsx, e2e/visual.spec.ts

Shell: security headers
  Path:     every address of the web app
  Expected: nothing to see. Every response carries `X-Content-Type-Options: nosniff`. Everything the Worker answers
            (pages, API, downloads, errors, redirects) also carries `Content-Security-Policy: frame-ancestors 'none'`,
            added to the response's own policy where it has one, so no site, ours included, can show a page in a frame.
            Static files get nosniff from public/_headers.
  Covered:  src/lib/cf/security-headers.test.ts, src/proxy.test.ts, e2e/security-headers.spec.ts

Shell: isolated pages
  Path:     every page under /chat, /library, /tickets and /admin
  Expected: nothing to see. These pages carry `Document-Isolation-Policy: isolate-and-credentialless`, so dictation's speech model can use threads (decision 0025), and `Permissions-Policy: microphone=(self)`. Sign-in, invites, /oauth, /open and the API never do. Someone whose session ended while moving around the app gets the sign-in page as a fresh load, so its bot check runs outside the isolated page.
            The model's files come from /api/dictation/model/<file>, whole or one byte range, for signed-in people only, with its licence and notice as plain text (LICENSE, NOTICE.md). The demo has none (404). Only the composer's mic asks for them, after the person agrees ([Chat: dictate a question](chat.md)).
  Covered:  src/proxy.test.ts, src/lib/dictation/serve-model.test.ts, src/lib/dictation/byte-range.test.ts,
            src/lib/dictation/r2-key.test.ts, workers/brain/test/dictation-model.test.ts, workers/brain/test/documents.test.ts,
            scripts/dictation-model.test.ts, src/components/auth/auth-form.test.tsx, e2e/page-isolation.spec.ts
