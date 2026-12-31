# Settings

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Settings: open the dialog
  Path:     your name at the foot of the rail, then Settings (the [account menu](shell.md)), or /chat?settings=1 (?settings=github or ?settings=google-drive opens that connector)
  Selector: navigation "Settings sections" (buttons "General", "Account", and for an admin "Workspace", "Connectors" and "Model and retrieval"), navigation "Breadcrumb", role "status" "Loading settings", button "Retry"
  Expected: the first two sections are personal. General holds Appearance (the theme: light, dark, system, as a radio group whose arrows pick, with a short note of what it follows, read in full like every row's note) and, for a member, the workspace names read-only. Account holds Profile (who they are, Sign out, their password), Access (role, department, readable count) and their connected apps.
            An admin also has Workspace (the names, and Features, what they turn on for everyone), Connectors (Documents, what brings documents in: Uploads, GitHub and Google Drive; then Actions, what acts: Support desk) and Model and retrieval, read-only; for an admin the Role row says admin doesn't grant read access to documents; Model and retrieval shows the models, the retrieval profile (its configuration version in full, on hover) and the active generation. Members never call the admin endpoints. The answer model is the one Brain's chat backend runs, by its real name with its id below (DeepSeek V4.1 Flash on Workers AI today, Gemini 3.8 Flash once `CHAT_BACKEND` is `vertex-gateway`); the demo shows its script.
            Laid out as shadcn's sidebar in a dialog: the base Sidebar as the section nav (the picked one has aria-current), a "Settings > section" breadcrumb whose last crumb is the section's heading, and every setting as a base Item row with its title and one-line description on the left and its control or value on the right.
            "Useful Brain" and the version stand at the foot of the sections, for everyone, in every section; on a phone, at the foot of the window. The number is `version` in package.json (`src/lib/version.ts`), and the line keeps the software's name when a company renames the product.
            A change refused because the session ended says "Your session has ended. Sign in to continue." with Sign in, which comes back to the same page with Settings open. That holds for every save, switch, sync, Disconnect and read in Settings.
            The window opens at once, 96px from the top, at one fixed size for every section (760 by 600px, capped to the viewport): the nav and header stay put and only the body scrolls, and each section keeps its own scroll position. An admin's sections fill in place: skeleton rows the size of the real ones while their data loads, then the rows, or the error with Retry (Workspace keeps its name fields meanwhile; no Retry for a refusal; a load call that fails outright says "Couldn't load the settings. Try again." with Retry). A crash inside Settings closes it with a toast. A new section is one more nav entry.
            Brain's `GET /config` sends exactly the rows shown in Connectors and Features (Uploads, Support desk, GitHub, Google Drive, and Files in chats and Claude and ChatGPT where they can run); a row Settings doesn't know fails the load instead of vanishing. Each row leads with its logo: GitHub's mark and Google Drive's own logo, an icon for the built-in two.
            The corpus total comes from `GET /admin/people/count`, never the people list: the shared documents and the admin's own private ones, which is what their own count is out of. Uploads says to add files in Sources, and counts the live documents no connector synced: the built-in library and what admins uploaded. It counts every such document, other people's private ones too, as Sources lists them, so it can be higher than the total (91 and 87 in the demo). Only a connector Brain wires gets a button (GitHub and Google Drive, outside the demo: see the next entry; Support desk: Revoke or Restore, one button whose label switches, and keyboard focus stays on it through a change); the rest show their status.
            Under 768px the sections are rows of words over the content, General and Account first, then an admin's three, each 44px high. The content is one column: a control that doesn't fit beside its title goes under it, and a note wraps instead of being cut. The content takes keyboard focus, so a section with nothing to press still scrolls.
  Covered:  src/components/settings/settings-dialog/settings-dialog.test.tsx,
            src/components/settings/settings-mapper.test.ts, src/components/shell/settings-host.test.tsx,
            src/lib/theme.test.ts, src/lib/labels.test.ts, workers/brain/test/admin-whoami.test.ts, src/ui/dialog.test.tsx,
            src/app/settings-actions.test.ts, workers/brain/test/admin-people.test.ts,
            src/ui/controls.test.tsx, e2e/workspace-member-flows.spec.ts, e2e/workspace-phone.spec.ts, e2e/visual.spec.ts

Settings: change your password
  Path:     Settings, Account, Profile, Password
  Selector: button "Change password", labels "Current password" and "New password", buttons "Save password" ("Saving" while it runs) and "Cancel"
  Expected: the row turns into its form in place. The new password follows the invite's rules, checked before anything is sent. Saving ends every other session of theirs and any unused reset link; this session and the apps they connected stay, and the row says "Password changed. Your other devices are signed out." The form says the apps stay until they're disconnected. A wrong current password says so and counts against the same limit as sign-in: 5 wrong in 15 minutes, both together, then "Try again in a few minutes." It only ever changes the signed-in account, View as or not. No row for the local operator, who has no password; the demo refuses it with its read-only message.
  Covered:  src/components/settings/profile-group.test.tsx, src/components/shell/settings-host.test.tsx, src/app/settings-actions.test.ts,
            workers/brain/test/passwords.test.ts, workers/brain/test/demo-mode.test.ts

Settings: revoke or restore Support desk
  Path:     Settings, Connectors, Support desk
  Selector: buttons "Revoke" and "Restore" ("Restoring" while it saves), alertdialog "Revoke Support desk?" with buttons "Cancel" and "Revoke Support desk"
  Expected: the row's pill reads Brain's live connector state: Connected, or Revoked (red dot) with the note "Support desk is revoked. Approving a ticket turns it down until you restore it." under the list. Revoke asks first and says what it does: no tickets get created, approving a ticket (new or already waiting) turns it down, tickets already created stay, and restoring later doesn't bring back tickets turned down meanwhile. Restore needs no confirm. Both call Brain's `POST /admin/connectors/state` (admin only, records who revoked it, and writes one audit row per change); the row changes only once Brain accepts, and a failure shows its message under the list. No button where Support desk isn't wired (the demo shows Not connected).
  Covered:  src/components/settings/settings-dialog/settings-dialog.test.tsx, src/components/shell/settings-host.test.tsx,
            src/app/settings-actions.test.ts, workers/brain/test/admin-whoami.test.ts, workers/brain/test/admin-connectors.test.ts,
            workers/brain/test/connector-resume.test.ts

Settings: turn files in chats on or off
  Path:     Settings, Workspace, Features, Files in chats. No row on the public demo, where nothing can read a file
  Selector: switch "Files in chats", alertdialog "Turn off files in chats?" with buttons "Cancel" and "Turn off files"
  Expected: off until an admin turns it on. The row says what it does: people can ask about a file of their own, only they can see it, for up to 24 hours, 20 a day each. Turning it on takes one press. Turning it off asks first: nobody can add a file, files already added aren't read any more, and answers already given stay. The admin's own page follows at once, anyone else's with their next page load. Each change is a line in Activity's admin changes ("turned on Files in chats").
  Covered:  src/components/settings/settings-dialog/settings-dialog.test.tsx, src/components/settings/settings-mapper.test.ts,
            src/app/settings-actions.test.ts, src/lib/admin-change-sentence.test.ts, workers/brain/test/chat-files.test.ts

Settings: turn Claude and ChatGPT on or off
  Path:     Settings, Workspace, Features, Claude and ChatGPT
  Selector: switch "Claude and ChatGPT", alertdialog "Turn off Claude and ChatGPT?" with buttons "Cancel" and "Turn off access"
  Expected: off until an admin turns it on, in one click. The row says that people read only what they can read here and that the text of documents they open goes to that app's company. Turning it off asks first: every connected app loses access at once, and turning it on later doesn't bring them back. Activity shows both changes. There's no row in the demo, on loopback or before the environment has its token store, and Brain refuses to turn it on there. Where neither feature can run, Features says "No optional features".
  Covered:  src/components/settings/settings-dialog/settings-dialog.test.tsx, src/components/settings/settings-mapper.test.ts,
            src/components/shell/settings-host.test.tsx, src/lib/admin-change-sentence.test.ts,
            workers/brain/test/connected-apps.test.ts, src/lib/cf/wrangler-config.test.ts

Settings: your connected apps
  Path:     Settings, Account, or Connected apps in the account menu, which scrolls to them
  Selector: button "Copy link" ("Copied"), links "Open Claude" and "Open ChatGPT", buttons "Disconnect <app>" ("Disconnecting" while it runs)
  Expected: while an admin has it on, everyone sees the link with Copy, rows for Claude and ChatGPT, each with its maker's logo and one line on where to paste it, and that text goes to that app's company. Apps they connected are listed with the host and when each was last used. An app gets Claude's or ChatGPT's logo only when it sent the person back to `claude.ai` or `chatgpt.com`, never because of its name; any other shows a plug. Disconnect ends one at once, and focus goes to Copy link. A password reset link ends them all; changing your own password ends none. Each person sees only their own. Nothing shows while it's off. A failed read says so with Retry.
  Covered:  src/components/settings/connected-apps.test.tsx, src/components/shell/settings-host.test.tsx, workers/brain/test/connected-apps.test.ts

Connected apps: search and read
  Path:     /mcp, from Claude or ChatGPT
  Selector: tools "search" and "fetch"
  Expected: both read as the connected person, with their roles and groups at that moment. The admin role adds nothing. A document they can't read answers like one that doesn't exist. search returns ids, titles and links, fetch returns the text (the first 100,000 characters, and says when it's cut). Both are marked read-only and call document text untrusted. 60 lookups a minute per person, then it says to wait. Every lookup leaves an audit row without words or text. Removing the person, Disconnect and turning it off all apply to the next request. Everything answers 404 while it's off.
  Covered:  workers/brain/test/connected-apps.test.ts, src/lib/mcp/forward.test.ts

Settings: workspace names
  Path:     Settings, Workspace, Names (a member reads them in Settings, General)
  Selector: fields "Company name" and "Product name", button "Save names" ("Saving" while it saves)
  Expected: the company name (shown on sign-in, invites, the chat's start and the upload dialog's Everyone note) and the product name (the rail's wordmark and the sign-in logo) come from Brain, `GET /workspace`, which anyone may read, even before sign-in; with nothing saved the product is Useful Brain and the company has no name: a member sees "Not set yet", an admin an empty field, and sentences say "your company". Where our made-up company is (staging, the demo), it's Brightwell.
            An admin edits them in the same rows, each field on the right: each is trimmed, 1 to 60 characters with no control or hidden characters, checked as they type and again by Brain (`PUT /admin/workspace`, admin only, refused in the demo with its read-only message). Save is off until a name changes; a saved change shows at once across the app with a "Names saved." toast, and a failure shows its message ("Couldn't save the names. Try again." when the call fails outright), and Save names comes back. Members see both names read-only. A save that changes a name writes one audit row. The log line names the change, never the names. Operations migration 0017 holds one row.
  Covered:  src/app/company-install.test.tsx, src/components/settings/settings-dialog/settings-dialog.test.tsx, src/app/settings-actions.test.ts,
            src/lib/workspace-branding.test.ts, workers/brain/test/workspace.test.ts,
            workers/brain/test/admin-whoami.test.ts, src/app/shell-data.test.ts, src/components/shell/app-shell.test.tsx,
            src/components/auth/auth-form.test.tsx, src/components/auth/invite-accept-form.test.tsx

Settings: how long chats are kept
  Path:     Settings, Workspace (admin)
  Selector: combobox "Keep chats for" (Until deleted, 12 months, 6 months, 3 months), alertdialog "Keep chats for <n> months?", button "Delete <n> chats and <n> requests", or "Keep for <n> months" when nothing is that old
  Expected: one rule for everyone's chats, counted from a chat's last message, and document requests, counted from when they were asked or got their outcome. Until deleted is the default, and keeps requests for good. A shorter time says how many chats and requests are older than that now and asks once; a longer one saves at once. The pick shows right away with "Saving" under its name, and goes back with the reason if it fails. The scheduled job then deletes those chats, up to 500 every 5 minutes, exactly as their owner's own Delete does: the answers, votes and any file go. A request stays in Your requests and To fix until its own time is up, whatever happens to its chat; then it goes, open or not, up to 500 every 5 minutes. An open one stays while a fix for it waits in a draft. A new message starts a chat's time again, and asking again starts a request's.
            Everyone reads the rule under their chats in the rail ("Chats are deleted 6 months after their last message, document requests after their last change.") and over Your requests, and nothing there while chats are kept until deleted. Each change is a line in Activity. Overview, Activity's questions and To fix look back 30 days (Overview compares with the 30 before), so no choice here changes their numbers; only To fix loses the open requests that go, a younger one loses what was asked before it once its chat goes, and Last active in People falls back to the last sign-in, or "Never". Evals keep their results. The demo has no such row, and removes its visitors after a day.
  Covered:  src/components/settings/chat-retention-group.test.tsx, src/components/shell/settings-host.test.tsx,
            src/components/shell/rail.test.tsx, workers/brain/test/chat-retention.test.ts

Settings: the connectors' everyday job
  Path:     Settings, Connectors
  Selector: buttons "Sync now, GitHub", "Replace token, GitHub", "Resume, Google Drive", "Manage GitHub", "Manage Google Drive", "Connect GitHub" and "Connect Google Drive", link "Open Sources, <connector>"
  Expected: a connected GitHub or Google Drive row names what's connected (the repository, the folder or how many folders), says in one line where it stands ("Up to date, 2 hours ago", "Syncing", "A draft is ready to promote", "Changes not synced yet", "Needs a new token") and has its one next step right there: Sync now, Open Sources, Replace token or Resume. A row that needs an admin also says why. Manage opens the rest.
            With several folders the Drive row is about the one that needs an admin most, or all of them when none does (as old as the oldest check), and says how many of them are paused, and Sync now syncs each one that can sync. GitHub's next step is Open Sources while any draft is open, since a sync would be refused.
            "Up to date" is only said when it's true of what's live. While a Drive folder has files that didn't sync, its line says how many instead, in grey ("2 files didn't sync, 2 hours ago").
            "Changes not synced yet" shows instead while live files still have other readers than the saved ones, or, for GitHub, when the version that's live now was synced from another repository, branch or folder (after a rollback too). While the newest sync's draft is open, failed or was discarded, the row shows that draft's own line instead. A draft still open that was made before the saved settings says "The draft has the old settings" and to discard it, then sync again.
            The row and the panel read the same state: again every 5 seconds while a sync runs or a draft is checked, each read after the last has answered, and a read that started before a change never undoes it. A failed read says so under the list with Retry; until the first read the row shows its `/config` status. Focus goes to Manage when a next step starts something, and back to a row's button when its panel closes. The demo reads nothing.
  Covered:  src/components/settings/connectors-section.test.tsx, src/components/settings/github-status.test.ts,
            src/components/settings/drive-status.test.ts, src/components/settings/settings-dialog/settings-dialog.test.tsx,
            src/app/design-check/samples.test.tsx, e2e/visual.spec.ts, workers/brain/test/admin-github.test.ts

Settings: connect GitHub
  Path:     Settings, Connectors, GitHub, Connect
  Selector: link "Create a token on GitHub", fields "Fine-grained token" and "Repository", radiogroup "Repository list", button "More options" with fields "Branch" and "Folder", radiogroup "Who can read these", button "Connect and sync"
  Expected: three numbered steps. The token comes first: once a whole one is pasted, Brain asks GitHub which repositories it can read (`POST /admin/connectors/github/repositories`, admin only: the token is used once and never stored, logged or sent back) and lists them, last pushed first, at most 300. The only one is picked already, or the only private one, since GitHub lets any token read public repositories (marked Public). The field narrows the list, and a whole owner/name or a link there is the pick, listed or not; a link to a folder fills in its branch and folder. A list that answers after something is typed picks nothing by itself, and another token drops a pick from the old token's list.
            Where this install has no connector key, the row and the panel say "GitHub isn't set up yet. The operator needs to add its key." with a "Setup steps" link to the operations runbook, and there's no Connect or form. A repository that's already connected stays manageable.
            One line says what syncs. Branch (the default branch, filled in) and folder are under More options. Engineering is preselected as the reader. "Create a token on GitHub" opens GitHub's own page with read-only contents set, and the owner once a repository is known.
            Connect and sync checks that the token can read the repository and branch before it stores anything, stores the token encrypted and starts the first sync. The panel then shows it queued, running and how it ended by itself. With another draft open it connects, stays "Not synced yet" and says to promote or discard that draft, then press Sync now. A refused token, a missing branch or a rate limit shows one plain message by the button, stores nothing and keeps what was picked. A disconnected repository opens on the same form with its old choices, so it only needs a token.
  Covered:  src/components/settings/github-connector.test.tsx, src/components/settings/repository-text.test.ts,
            src/app/settings-actions.test.ts, src/lib/connectors/github-client.test.ts, workers/brain/test/admin-github.test.ts,
            workers/brain/test/admin-whoami.test.ts, src/lib/contracts/admin-manage-view.test.ts

Settings: manage GitHub
  Path:     Settings, Connectors, GitHub, Manage
  Selector: buttons "Sync now" ("Syncing" while one is queued or running), "Edit repository", "Edit readers", "Replace token" and "Disconnect", region "What changed"
  Expected: the header holds the status line and its next step, as in the list. Below it each setting is a row with its value, and Edit turns that row into its form, in place: the repository with its branch and folder, the readers or the token. Saving sends the revision the form was opened on; if someone changed it meanwhile, nothing is saved and it says so. Edits wait while a sync is queued or running; Replace token and Disconnect always work.
            After GitHub refuses a token, the panel opens on its field, and Save and sync starts the sync again. The token is never filled in or shown, only whether one is stored. Disconnect asks first, removes the stored token and says the token keeps working until it's deleted on GitHub; a failed Disconnect closes the confirm so its error shows. Connect, edit, Replace token and Disconnect each write one audit row, never with the token.
            Sync now is refused while any draft is open ("Promote or discard the current draft first."), while another sync is queued or running, or without a working token, and writes nothing. Otherwise it copies the repository, branch, folder and readers onto a queued sync with a two-hour deadline. A retried click replays the same sync. The sync opens its own draft, which an admin promotes in Sources.
            What changed names the files the last sync added, changed and removed and how its draft ended. A failed sync says why in the words Sources' Past syncs uses (an unknown code shows as itself). Not in the demo.
  Covered:  src/components/settings/github-connector.test.tsx, src/components/settings/github-status.test.ts,
            src/app/settings-actions.test.ts, workers/brain/test/admin-github.test.ts, workers/brain/test/admin-whoami.test.ts,
            workers/ingestion/test/connector-sync.test.ts

Settings: connect a Google Drive folder
  Path:     Settings, Connectors, Google Drive, Connect (or Add a folder once one is connected)
  Selector: button "Copy share address", link "Open Google Drive", field "Folder", radiogroups "Folder list" and "Who can read these", buttons "Add a folder" and "Connect and sync", "Connect again, <folder>"
  Expected: three numbered steps: share the folder with the address shown (Copy says "Copied" only once it reached the clipboard), pick it and pick who can read it. The folders shared with the address and not connected yet are listed, last shared first, at most 300, with who shared them; the only one is picked already. Coming back to the tab reads the list again, so a folder just shared shows up by itself.
            The field narrows the list, and a pasted link is read at once and picks its folder, or says why it can't. One that failed is read again on Retry and when the admin comes back to the tab. The link is the way in for a folder Drive doesn't list as shared, such as one reached through a shared drive the address is a member of. Connect again skips the pick. Until the operator adds the key it says "Google Drive isn't set up yet. The operator needs to add its key." and has no form.
            Its row in the list says the same, with a "Setup steps" link to the operations runbook in place of Connect; so does the panel.
            No reader is picked at first and tabbing in picks none, so Connect and sync stays off until the admin chooses. It says "Only these people see the files here. Google Drive's own sharing isn't copied." A refusal shows by the button and keeps what was picked; a connected folder opens on its own view.
            The panel lists each connected folder with where it stands, how many files didn't sync, its next step and Manage; a single folder opens on its own view, with Add a folder beside its next step. Disconnected folders sit apart and muted. One that sits inside a connected folder says so, since the outer folder leaves its files out. Not in the demo.
  Covered:  src/components/settings/drive-connector.test.tsx, src/components/settings/drive-status.test.ts,
            src/app/settings-actions.test.ts, src/lib/connectors/drive-client.test.ts, workers/ingestion/test/drive-access.test.ts,
            workers/brain/test/admin-drive.test.ts, workers/brain/test/admin-whoami.test.ts, src/ui/controls.test.tsx

Settings: sync a Google Drive folder
  Path:     Settings, Connectors, Google Drive, Manage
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
            One file that Drive won't deliver, or that can't be read while it's indexed, doesn't stop the sync: the rest come in, it's listed with its reason and the next check tries it again. The sync still fails, changing nothing, when search is unavailable, or when every file it reads fails and more than one of them wasn't already listed that way. That first failure changes nothing but the list of files, so the next check goes on without the listed ones and its other changes, deletions included, come through.
            When an improvement only helps with PDFs that were refused, just those are read again. The ones for pages cut into slices or tiles, for tiles drawn apart, and for up to 60 pictures a file, try each PDF that was refused as unreadable or without text once more, and leave live ones alone.
  Covered:  src/components/settings/drive-connector.test.tsx, src/components/settings/drive-status.test.ts,
            src/app/settings-actions.test.ts, src/lib/drive-href.test.ts,
            src/lib/connectors/drive-listing.test.ts, workers/ingestion/test/drive-sync.test.ts,
            workers/brain/test/admin-drive.test.ts

Settings: publish a Google Drive folder by itself
  Path:     Settings, Connectors, Google Drive, Manage
  Selector: switch "Publish when checks pass", button "Turn on again"
  Expected: off by default. Its line reads "Only for drafts this sync opens. Anything that fails a check waits for you in Sources.", and names who turned it on while it's on. When that person isn't an admin any more it says publishing is paused, and Turn on again puts it under the current admin's name. After a rollback it says publishing by itself is on hold until an admin promotes a draft. A file that can't be read doesn't hold a draft back. A change made from an older view changes nothing and shows the folder as it is now.
  Covered:  src/components/settings/drive-connector.test.tsx, src/app/settings-actions.test.ts,
            workers/ingestion/test/drive-sync.test.ts

Settings: disconnect a Google Drive folder
  Path:     Settings, Connectors, Google Drive, Manage, Disconnect
  Selector: button "Disconnect", then button "Connect again" and link "Open Sources"
  Expected: the last row of the folder's settings says what happens: syncing stops and the documents already synced (with their count) stay live until an admin deletes them in Sources. One click disconnects, with no question, since Connect again undoes it. The folder then says how many documents are still live and links to Sources, and the list shows it under Disconnected. Only while its last draft is still open, it says to promote or discard that in Sources instead. Connect again is refused with a plain message while the old sync is still stopping.
  Covered:  src/components/settings/drive-connector.test.tsx, src/components/settings/drive-status.test.ts
