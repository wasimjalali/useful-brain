# Settings

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Settings: open the window
  Path:     your name at the foot of the rail, then Settings (the [account menu](shell.md)), or /chat?settings=1 (?settings=github or ?settings=google-drive opens that source)
  Selector: navigation "Settings sections" (buttons "Look", "Account" and "Your apps"; for an admin also "Names", "Documents", "Features", "Keep chats" and "Version <n>"), role "status" "Loading settings", buttons "Retry" and "Close settings"
  Expected: a quiet sidebar on the left; on the right the open section, a picture over its controls. The first three sections are the person's own. An admin has four more, for everyone, under the company's name ("Your company" until it has one). A highlight slides to the open section, and what's set now stands beside it: the theme, how many apps are connected, how many documents are live, how many features are on, how long chats are kept. The others show theirs under the pointer or the keyboard's focus.
            Each picture shows what's true: it follows what's saved, so a change that fails puts it back. Where a picture says something its controls don't (the counts in Account and Documents, the steps behind the version), a screen reader reads it; the others are left out of its way. A part goes grey while its switch is off, its words still readable, and so does the exchange in Your apps where Claude and ChatGPT are off or aren't set up. What an install can't run isn't drawn in Features. Sample words in a picture are never made-up facts about the company.
            A member's version is plain text. An admin's opens how an answer is made: up to how many passages, only from documents the person can read, which model writes it by its real name (the demo shows its script), how it searches (by words only from an update that changes the search model until a Re-index is promoted), and the version. Members never call the admin endpoints, and an admin's section asked for by a member opens Look.
            The window opens at once, 96px from the top, at one fixed size for every section (760 by 600px, capped to the viewport): the sidebar and the close button stay put, only the section scrolls, and each keeps its own scroll position. An admin's sections hold their place with a still picture and rows while their data loads, then show it, or the error with Retry (Names waits for nothing; no Retry for a refusal; a load call that fails outright says "Couldn't load the settings. Try again." with Retry). A crash inside Settings closes it with a toast.
            A change refused because the session ended says "Your session has ended. Sign in to continue." with Sign in, which comes back to the same page with Settings open. That holds for every save, switch, sync, Disconnect and read in Settings.
            Brain's `GET /config` sends exactly the rows shown in Documents and Features (Uploads, GitHub, Google Drive and Support desk, and Files in chats and Claude and ChatGPT where they can run); a row Settings doesn't know fails the load instead of vanishing.
            On a phone (600px and under) the sidebar is a strip over the section that scrolls sideways, fades at its end to show there's more, and brings the open section into sight, the version last. Every control is 44px for a finger. The window takes the focus as it opens, so the first section shows its ring only with the first Tab. The section takes keyboard focus, so one with nothing to press still scrolls. With reduced motion nothing slides.
  Covered:  src/components/settings/settings-dialog/settings-dialog.test.tsx,
            src/components/settings/settings-mapper.test.ts, src/components/shell/settings-host.test.tsx,
            src/lib/labels.test.ts, workers/brain/test/admin-whoami.test.ts, src/ui/dialog.test.tsx,
            src/app/settings-actions.test.ts, workers/brain/test/admin-people.test.ts,
            e2e/workspace-member-flows.spec.ts, e2e/workspace-phone.spec.ts, e2e/visual.spec.ts

Settings: pick a theme
  Path:     Settings, Look
  Selector: radiogroup "Theme" with radios "Light", "Dark" and "Same as device"
  Expected: the app drawn small in the theme that's on, over the three to choose from, each drawn in its own colors. A pick changes the whole app at once and is remembered on this device; Same as device follows it. The arrow keys pick too. The account menu's Theme is the same choice.
  Covered:  src/components/settings/settings-dialog/settings-dialog.test.tsx, src/lib/theme.test.ts, e2e/workspace-member-flows.spec.ts

Settings: your account
  Path:     Settings, Account
  Selector: button "Change password"
  Expected: today's questions as a ring out of the most one person can ask ("24 of 200 today", counted from the same rows as the limit, midnight to midnight UTC), the documents they can read and their connected apps. No ring where nothing limits questions (the demo and loopback), and no apps where they're off. Under it, who they are: their name, their email and Admin or their department, a line each, a long one cut with an ellipsis. When the counts can't be read it says so with Retry, and the rest stays. Sign out is in the [account menu](shell.md).
  Covered:  src/components/settings/account-section.test.tsx, src/components/shell/settings-host.test.tsx, workers/brain/test/question-limits.test.ts

Settings: change your password
  Path:     Settings, Account
  Selector: button "Change password", labels "Current password" and "New password", buttons "Save password" ("Saving" while it runs) and "Cancel"
  Expected: the button opens its form under the person's name. The new password follows the invite's rules, checked before anything is sent. Saving ends every other session of theirs and any unused reset link; this session and the apps they connected stay, and the section says "Password changed. Your other devices are signed out." The form says the apps stay until they're disconnected. A wrong current password says so and counts against the same limit as sign-in: 5 wrong in 15 minutes, both together, then "Try again in a few minutes." It only ever changes the signed-in account, View as or not. No button for the local operator, who has no password; the demo refuses it with its read-only message.
  Covered:  src/components/settings/account-section.test.tsx, src/components/shell/settings-host.test.tsx, src/app/settings-actions.test.ts,
            workers/brain/test/passwords.test.ts, workers/brain/test/demo-mode.test.ts

Settings: turn support tickets on or off
  Path:     Settings, Features, Send support tickets
  Selector: switch "Send support tickets", alertdialog "Turn off support tickets?" with buttons "Cancel" and "Turn off tickets"
  Expected: the switch is Brain's live state of the Support desk connector. Turning it off asks first and says what it does: no tickets get created, approving a ticket (new or already waiting) turns it down, tickets already created stay, and turning it on later doesn't bring back tickets turned down meanwhile. While it's off the row says so. Turning it on takes one press. Both call Brain's `POST /admin/connectors/state` (admin only, records who revoked it, and writes one audit row per change); the switch changes only once Brain accepts, and a failure shows its message under the rows. Where Support desk isn't wired (the demo) the row says "Not set up here" and has no switch.
  Covered:  src/components/settings/features-section.test.tsx, src/components/shell/settings-host.test.tsx,
            src/app/settings-actions.test.ts, workers/brain/test/admin-whoami.test.ts, workers/brain/test/admin-connectors.test.ts,
            workers/brain/test/connector-resume.test.ts

Settings: turn files in chats on or off
  Path:     Settings, Features, Add files to a chat. No row on the public demo, where nothing can read a file
  Selector: switch "Add files to a chat", alertdialog "Turn off files in chats?" with buttons "Cancel" and "Turn off files"
  Expected: off until an admin turns it on. The row says that only the person who added a file can see it. Off, the file and the plus button fade in the picture of the composer. Turning it on takes one press. Turning it off asks first: nobody can add a file, files already added aren't read any more, and answers already given stay. The admin's own page follows at once, anyone else's with their next page load. Each change is a line in Activity's admin changes ("turned on Files in chats").
  Covered:  src/components/settings/features-section.test.tsx, src/components/shell/settings-host.test.tsx,
            src/app/settings-actions.test.ts, src/lib/admin-change-sentence.test.ts, workers/brain/test/chat-files.test.ts

Settings: turn Claude and ChatGPT on or off
  Path:     Settings, Features, Use Claude and ChatGPT
  Selector: switch "Use Claude and ChatGPT", alertdialog "Turn off Claude and ChatGPT?" with buttons "Cancel" and "Turn off access"
  Expected: off until an admin turns it on, in one click. The row says that people use their own account and that the text of documents they open goes to that app's company. Turning it off asks first: every connected app loses access at once, and turning it on later doesn't bring them back. Activity shows both changes. There's no row in the demo, on loopback or before the environment has its token store, and Brain refuses to turn it on there.
  Covered:  src/components/settings/features-section.test.tsx, src/components/shell/settings-host.test.tsx,
            src/lib/admin-change-sentence.test.ts,
            workers/brain/test/connected-apps.test.ts, src/lib/cf/wrangler-config.test.ts

Settings: your connected apps
  Path:     Settings, Your apps, or Connected apps in the account menu
  Selector: buttons "Connect Claude", "Connect ChatGPT" and "Connect another app", "Back to Your apps", "Copy link" ("Copied"), links "Open Claude" and "Open ChatGPT", buttons "Disconnect <app>" ("Disconnecting" while it runs)
  Expected: one question as it goes in Claude, over a row for Claude and one for ChatGPT: Connected and when it was last used, or Connect. Connect opens two steps in the same place: copy the link, then where to paste it in that app; they say that it reads only what the person can read and that the text goes to that app's company. Going back reads the apps again. Connect another app has the same link for anything else that works with remote MCP servers.
            An app gets Claude's or ChatGPT's logo and row only when it sent the person back to `claude.ai` or `chatgpt.com`, never because of its name; any other has a plug and its host on a row of its own. Disconnect ends one at once, and focus goes to the button that connects it again. A password reset link ends them all; changing your own password ends none. Each person sees only their own.
            While it's off the section says "Claude and ChatGPT are off here." (an admin whose install can't run it reads "aren't set up here"), the picture is grey, and an admin who can turn it on gets Open Features. A failed read says so with Retry.
  Covered:  src/components/settings/apps-section.test.tsx, src/components/shell/settings-host.test.tsx, workers/brain/test/connected-apps.test.ts

Connected apps: search and read
  Path:     /mcp, from Claude or ChatGPT
  Selector: tools "search" and "fetch"
  Expected: both read as the connected person, with their roles and groups at that moment. The admin role adds nothing. A document they can't read answers like one that doesn't exist. search returns ids, titles and links, fetch returns the text (the first 100,000 characters, and says when it's cut). Both are marked read-only and call document text untrusted. 60 lookups a minute per person, then it says to wait. Every lookup leaves an audit row without words or text. Removing the person, Disconnect and turning it off all apply to the next request. Everything answers 404 while it's off.
  Covered:  workers/brain/test/connected-apps.test.ts, src/lib/mcp/forward.test.ts

Settings: workspace names
  Path:     Settings, Names, or Name your company in the rail while it has no name
  Selector: fields "Company" and "App name", button "Save names" ("Saving" while it saves)
  Expected: the company name (shown on sign-in, invites, the chat's start and the upload dialog's Everyone note) and the app's name (the rail's wordmark and the sign-in logo) come from Brain, `GET /workspace`, which anyone may read, even before sign-in; with nothing saved the app is Useful Brain and the company has no name: the field is empty, and sentences say "your company". Where our made-up company is (staging, the demo), it's Brightwell.
            The picture is the sign-in page with the names as they're typed. Each is trimmed, 1 to 60 characters with no control or hidden characters, checked as they type and again by Brain (`PUT /admin/workspace`, admin only, refused in the demo with its read-only message). Save names shows once a name changes; a saved change shows at once across the app with a "Names saved." toast, and a failure shows its message ("Couldn't save the names. Try again." when the call fails outright), and Save names comes back. A save that changes a name writes one audit row. The log line names the change, never the names. Operations migration 0017 holds one row.
  Covered:  src/app/company-install.test.tsx, src/components/settings/names-section.test.tsx, src/app/settings-actions.test.ts,
            src/lib/workspace-branding.test.ts, workers/brain/test/workspace.test.ts,
            workers/brain/test/admin-whoami.test.ts, src/app/shell-data.test.ts, src/components/shell/app-shell.test.tsx,
            src/components/auth/auth-form.test.tsx, src/components/auth/invite-accept-form.test.tsx

Settings: how long chats are kept
  Path:     Settings, Keep chats (admin)
  Selector: radiogroup "Keep chats for" (Always, 12 months, 6 months, 3 months), alertdialog "Keep chats for <n> months?", button "Delete <n> chats and <n> requests", or "Keep for <n> months" when nothing is that old
  Expected: one rule for everyone's chats, counted from a chat's last message, and document requests, counted from when they were asked or got their outcome. Always is the default: chats stay until someone deletes them, and requests for good. The picture shows chats by age, and the ones a choice would delete fade and are struck through, also while it asks. A shorter time says how many chats and requests are older than that now and asks once; a longer one saves at once. The arrow keys move without picking, so nobody passes through a shorter one. The pick shows right away with "Saving", and goes back with the reason if it fails or they cancel.
            The scheduled job then deletes those chats, up to 500 every 5 minutes, exactly as their owner's own Delete does: the answers, votes and any file go. A request stays in Your requests and To fix until its own time is up, whatever happens to its chat; then it goes, open or not, up to 500 every 5 minutes. An open one stays while a fix for it waits in a draft. A new message starts a chat's time again, and asking again starts a request's.
            Everyone reads the rule under their chats in the rail ("Chats are deleted 6 months after their last message, document requests after their last change.") and over Your requests, and nothing there while chats are kept until deleted. Each change is a line in Activity. Overview, Activity's questions and To fix look back 30 days (Overview compares with the 30 before), so no choice here changes their numbers; only To fix loses the open requests that go, a younger one loses what was asked before it once its chat goes, and Last active in People falls back to the last sign-in, or "Never". Evals keep their results. The demo has nothing to pick: it says it deletes each visitor's chats after a day.
  Covered:  src/components/settings/keep-chats-section.test.tsx, src/components/shell/settings-host.test.tsx,
            src/components/shell/rail.test.tsx, workers/brain/test/chat-retention.test.ts

Settings: where documents come from
  Path:     Settings, Documents
  Selector: buttons "Uploads", "GitHub" and "Google Drive" (each a whole row), "Back to Documents"
  Expected: the sources that are connected, drawn on their way into the library, with how many documents are live. Under it a row for each source says in one line where it stands ("Up to date, 2 hours ago", "Syncing", "A draft is ready to promote", "Changes not synced yet", "Needs a new token", "Not connected", "Not set up yet") and opens its own view in the same place, whose first line is the one next step. Focus goes to that view's heading, and back to the row on the way out. Pressing Documents in the sidebar goes back too.
            With several folders the Drive row is about the one that needs an admin most, which it names, or all of them when none does (as old as the oldest check), and says how many of them are paused. GitHub's next step is Open Sources while any draft is open, since a sync would be refused.
            "Up to date" is only said when it's true of what's live. While a Drive folder has files that didn't sync, its line says how many instead, in grey ("2 files didn't sync, 2 hours ago").
            "Changes not synced yet" shows instead while live files still have other readers than the saved ones, or, for GitHub, when the version that's live now was synced from another repository, branch or folder (after a rollback too). While the newest sync's draft is open, failed or was discarded, the row shows that draft's own line instead. A draft still open that was made before the saved settings says "The draft has the old settings" and to discard it, then sync again.
            The row and the view read the same state: again every 5 seconds while a sync runs or a draft is checked, each read after the last has answered, and a read that started before a change never undoes it. A failed read says so under the rows with Retry; until the first read the row shows its `/config` status. The demo reads nothing, and its GitHub and Google Drive rows don't open.
            The total comes from `GET /admin/people/count`, never the people list: the shared documents and the admin's own private ones. Uploads counts the live documents no connector synced, other people's private ones too, as Sources lists them; where that's more than the total (91 and 87 in the demo) its row says "Files you add yourself" instead.
  Covered:  src/components/settings/documents-section.test.tsx, src/components/settings/github-status.test.ts,
            src/components/settings/drive-status.test.ts, src/components/settings/settings-dialog/settings-dialog.test.tsx,
            src/app/design-check/samples.test.tsx, e2e/visual.spec.ts, workers/brain/test/admin-github.test.ts

Settings: upload documents
  Path:     Settings, Documents, Uploads
  Selector: heading "Upload documents", the fields and buttons of [Sources' upload window](admin-sources.md), then heading "Files added" with link "Open Sources"
  Expected: the same upload as in Sources, in this window: who can read the files, their dates and each file's progress. Once they're in, it says they're in the draft and that nothing changes for readers until it's promoted in Sources. Sources and Overview show the draft without a reload, also as the page behind this window.
  Covered:  src/components/settings/documents-section.test.tsx, src/components/admin/sources/upload-dialog.test.tsx

Settings: connect GitHub
  Path:     Settings, Documents, GitHub
  Selector: link "Create a token on GitHub", fields "Fine-grained token" and "Repository", radiogroup "Repository list", button "More options" with fields "Branch" and "Folder", radiogroup "Who can read these", button "Connect and sync"
  Expected: three numbered steps. The token comes first: once a whole one is pasted, Brain asks GitHub which repositories it can read (`POST /admin/connectors/github/repositories`, admin only: the token is used once and never stored, logged or sent back) and lists them, last pushed first, at most 300. The only one is picked already, or the only private one, since GitHub lets any token read public repositories (marked Public). The field narrows the list, and a whole owner/name or a link there is the pick, listed or not; a link to a folder fills in its branch and folder. A list that answers after something is typed picks nothing by itself, and another token drops a pick from the old token's list.
            Where this install has no connector key, the row says "Not set up yet" and its view says "GitHub isn't set up yet. The operator needs to add its key." with "Open the setup steps", a link to the operations runbook, and there's no form. A repository that's already connected stays manageable.
            One line says what syncs. Branch (the default branch, filled in) and folder are under More options. Engineering is preselected as the reader. "Create a token on GitHub" opens GitHub's own page with read-only contents set, and the owner once a repository is known.
            Connect and sync checks that the token can read the repository and branch before it stores anything, stores the token encrypted and starts the first sync. The panel then shows it queued, running and how it ended by itself. With another draft open it connects, stays "Not synced yet" and says to promote or discard that draft, then press Sync now. A refused token, a missing branch or a rate limit shows one plain message by the button, stores nothing and keeps what was picked. A disconnected repository opens on the same form with its old choices, so it only needs a token.
  Covered:  src/components/settings/github-connector.test.tsx, src/components/settings/repository-text.test.ts,
            src/app/settings-actions.test.ts, src/lib/connectors/github-client.test.ts, workers/brain/test/admin-github.test.ts,
            workers/brain/test/admin-whoami.test.ts, src/lib/contracts/admin-manage-view.test.ts

Settings: manage GitHub
  Path:     Settings, Documents, GitHub
  Selector: buttons "Sync now" ("Syncing" while one is queued or running), "Edit repository", "Edit readers", "Replace token" and "Disconnect", region "What changed"
  Expected: the header holds the status line and its next step. Below it each setting is a row with its value, and Edit turns that row into its form, in place: the repository with its branch and folder, the readers or the token. Saving sends the revision the form was opened on; if someone changed it meanwhile, nothing is saved and it says so. Edits wait while a sync is queued or running; Replace token and Disconnect always work.
            After GitHub refuses a token, the panel opens on its field, and Save and sync starts the sync again. The token is never filled in or shown, only whether one is stored. Disconnect asks first, removes the stored token and says the token keeps working until it's deleted on GitHub; a failed Disconnect closes the confirm so its error shows. Connect, edit, Replace token and Disconnect each write one audit row, never with the token.
            Sync now is refused while any draft is open ("Promote or discard the current draft first."), while another sync is queued or running, or without a working token, and writes nothing. Otherwise it copies the repository, branch, folder and readers onto a queued sync with a two-hour deadline. A retried click replays the same sync. The sync opens its own draft, which an admin promotes in Sources.
            What changed names the files the last sync added, changed and removed and how its draft ended. A failed sync says why in the words Sources' Past syncs uses (an unknown code shows as itself). Not in the demo.
  Covered:  src/components/settings/github-connector.test.tsx, src/components/settings/github-status.test.ts,
            src/app/settings-actions.test.ts, workers/brain/test/admin-github.test.ts, workers/brain/test/admin-whoami.test.ts,
            workers/ingestion/test/connector-sync.test.ts

Settings: connect a Google Drive folder
  Path:     Settings, Documents, Google Drive (or Add a folder once one is connected)
  Selector: button "Copy share address", link "Open Google Drive", field "Folder", radiogroups "Folder list" and "Who can read these", buttons "Add a folder" and "Connect and sync", "Connect again, <folder>"
  Expected: three numbered steps: share the folder with the address shown (Copy says "Copied" only once it reached the clipboard), pick it and pick who can read it. The folders shared with the address and not connected yet are listed, last shared first, at most 300, with who shared them; the only one is picked already. Coming back to the tab reads the list again, so a folder just shared shows up by itself.
            The field narrows the list, and a pasted link is read at once and picks its folder, or says why it can't. One that failed is read again on Retry and when the admin comes back to the tab. The link is the way in for a folder Drive doesn't list as shared, such as one reached through a shared drive the address is a member of. Connect again skips the pick. Until the operator adds the key it says "Google Drive isn't set up yet. The operator needs to add its key." and has no form.
            Its row says "Not set up yet", and "Open the setup steps" links to the operations runbook.
            No reader is picked at first and tabbing in picks none, so Connect and sync stays off until the admin chooses. It says "Only these people see the files here. Google Drive's own sharing isn't copied." A refusal shows by the button and keeps what was picked; a connected folder opens on its own view.
            The panel lists each connected folder with where it stands, how many files didn't sync, its next step and Manage; a single folder opens on its own view, with Add a folder beside its next step. Disconnected folders sit apart and muted. One that sits inside a connected folder says so, since the outer folder leaves its files out. Not in the demo.
  Covered:  src/components/settings/drive-connector.test.tsx, src/components/settings/drive-status.test.ts,
            src/app/settings-actions.test.ts, src/lib/connectors/drive-client.test.ts, workers/ingestion/test/drive-access.test.ts,
            workers/brain/test/admin-drive.test.ts, workers/brain/test/admin-whoami.test.ts, src/ui/controls.test.tsx

Settings: sync a Google Drive folder
  Path:     Settings, Documents, Google Drive
  Selector: buttons "Sync now" ("Syncing" while one is queued or running), "Pause", "Resume" and "Edit readers", link "Open Sources", region "What changed", buttons "Show all <n> files" and "Show fewer"
  Expected: the folder's header has the one thing to know and its next step: a queued or running sync (the first one says it can take a few minutes), "Checking the draft" (usually within 5 minutes), "A draft is ready to promote", "The draft can't go live" (its checks failed and it's still open), "The draft failed" (it closed by itself, so there's nothing to do in Sources), "The draft was discarded", "The draft has the old settings" (its readers changed after it was made), "Paused", "Paused, changes not synced yet", "Sync failed" with its reason, "Sync stopped" (its draft was discarded or a newer version went live, so nothing is wrong with the folder), "Waiting for another draft", "Changes not synced yet" (live files keep the old readers until the next sync is published) or "Up to date". What's next in Sources links there. After a failure the share address shows again, since the reason can ask to share the folder.
            Sync now replays the same request after a lost answer. A paused folder offers Resume in its place. Edit readers turns the Readers row into its form, in place, starts from the current ones and says "Changes apply after the next sync is published."; if someone changed the folder first, nothing is saved and it says so. Last sync shows its result and local time.
            What changed holds the newest sync that changed something: the counts, when, how it ended (published by itself, by an admin, or discarded) and the file names, folded after five. Files that didn't sync each show their reason and a link that opens them in Google Drive in a new tab (https links on docs.google.com or drive.google.com only).
            While a sync runs or a draft is checked the panel reads again every 5 seconds, one read at a time, until it settles or closes. A read that started before a change never undoes it on screen.
            Each file is indexed with its own text, also two Google Docs that share a name and a modified time.
            A file left out because its downloads were off comes in with the next check once they're on.
            When the way PDFs are read improves, the hourly check reads the folder's PDFs again by itself, up to 10 per check, the longest untried first: ones that failed and live ones read the old way. Once 6 of the day's 10 check runs are used (60 of 100 on a company's own install), no sync reads them again until the next day (UTC), Sync now included, so the rest are left for uploads and real edits. New and changed files still come in, and Sync now still tries a listed file that has no text yet.
            While files wait like that, the folder's view says how many, above its settings: "2 files can't be read again until after midnight UTC." The count is worked out on each read, so the line goes once the day's runs are back or the files are read; a paused folder, a running sync or an open draft doesn't show it. One that can't be read for a passing reason is tried in three checks at most, and after that only when an admin presses Sync now while the day still has those runs. One that reads the same opens no draft, one that can't be read any more keeps its live text and shows its reason, and other files aren't read again.
            A file that can't come in keeps the last text that worked, under the folder's readers: when an admin changes them, that document gets the new ones in the same draft as the rest, shows as Changed and stays in the list of files that didn't sync with its reason. Only a file deleted, moved out or emptied by its owner takes its document out. A PDF or picture without text counts as unread, not emptied.
            One file that Drive won't deliver, or that can't be read while it's indexed, doesn't stop the sync: the rest come in, it's listed with its reason and the next check tries it again. The sync still fails, changing nothing, when search is unavailable, when no model answered for a file it isn't already listed for, or when every file it reads fails and more than one of them wasn't already listed that way. That first failure changes nothing but the list of files, so the next check goes on without the listed ones and its other changes, deletions included, come through.
            When an improvement only helps with PDFs that were refused, just those are read again. The ones for pages cut into slices or tiles, for tiles drawn apart, and for up to 60 pictures a file, try each PDF that was refused as unreadable or without text once more, and leave live ones alone.
  Covered:  src/components/settings/drive-connector.test.tsx, src/components/settings/drive-status.test.ts,
            src/app/settings-actions.test.ts, src/lib/drive-href.test.ts,
            src/lib/connectors/drive-listing.test.ts, workers/ingestion/test/drive-sync.test.ts,
            workers/brain/test/admin-drive.test.ts

Settings: publish a Google Drive folder by itself
  Path:     Settings, Documents, Google Drive
  Selector: switch "Publish when checks pass", button "Turn on again"
  Expected: off by default. Its line reads "Only for drafts this sync opens. Anything that fails a check waits for you in Sources.", and names who turned it on while it's on. When that person isn't an admin any more it says publishing is paused, and Turn on again puts it under the current admin's name. After a rollback it says publishing by itself is on hold until an admin promotes a draft. A file that can't be read doesn't hold a draft back. A change made from an older view changes nothing and shows the folder as it is now.
  Covered:  src/components/settings/drive-connector.test.tsx, src/app/settings-actions.test.ts,
            workers/ingestion/test/drive-sync.test.ts

Settings: disconnect a Google Drive folder
  Path:     Settings, Documents, Google Drive, Disconnect
  Selector: button "Disconnect", then button "Connect again" and link "Open Sources"
  Expected: the last row of the folder's settings says what happens: syncing stops and the documents already synced (with their count) stay live until an admin deletes them in Sources. One click disconnects, with no question, since Connect again undoes it. The folder then says how many documents are still live and links to Sources, and the list shows it under Disconnected. Only while its last draft is still open, it says to promote or discard that in Sources instead. Connect again is refused with a plain message while the old sync is still stopping.
  Covered:  src/components/settings/drive-connector.test.tsx, src/components/settings/drive-status.test.ts
