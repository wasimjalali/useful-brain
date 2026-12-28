# Settings

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Settings: open the dialog
  Path:     the rail's account menu, or /chat?settings=1
  Selector: navigation "Settings sections" (buttons "General", "Account", "Model and retrieval", "Connectors"), navigation "Breadcrumb", role "status" "Loading settings", button "Retry"
  Expected: General holds Appearance (the theme: light, dark, system, as a radio group whose arrows pick, with a short note of what it follows, read in full like every row's note) and Workspace (the names); Account holds the account, the active generation and readable count; for an admin the Role row says admin doesn't grant read access to documents; admins also see models, retrieval profile (its configuration version in full, on hover) and connectors, members never call the admin endpoints. The answer model is the one Brain's chat backend runs, by its real name with its id below (DeepSeek V4.1 Flash on Workers AI today, Gemini 3.8 Flash once `CHAT_BACKEND` is `vertex-gateway`); the demo shows its script.
            Laid out as shadcn's sidebar in a dialog: the base Sidebar as the section nav (the picked one has aria-current), a "Settings > section" breadcrumb whose last crumb is the section's heading, and every setting as a base Item row with its title and one-line description on the left and its control or value on the right.
            The window opens at once, 96px from the top, at one fixed size for every section (760 by 600px, capped to the viewport): the nav and header stay put and only the body scrolls, and each section keeps its own scroll position. An admin's sections fill in place: skeleton rows the size of the real ones while their data loads, then the rows, or the error with Retry (no Retry for a refusal; a load call that fails outright says "Couldn't load the settings. Try again." with Retry). A crash inside Settings closes it with a toast. A new section is one more nav entry.
            In Connectors, Brain's `GET /config` sends exactly the rows shown (Uploads, Support desk, GitHub, Google Drive); a row Settings doesn't know fails the load instead of vanishing. Each row leads with its logo: GitHub's mark and Google Drive's own logo, an icon for the built-in two. The corpus total comes from `GET /admin/people/count`, never the people list. Uploads counts the live documents no connector synced: the built-in library and what admins uploaded. Only a connector Brain wires gets a button (GitHub and Google Drive, outside the demo: Connect, or Manage once set up, which opens its panel, and focus returns to that button when the panel closes; Support desk: Revoke or Restore, one button whose label switches, and keyboard focus stays on it through a change); the rest show their status.
  Covered:  src/components/settings/settings-dialog/settings-dialog.test.tsx,
            src/components/settings/settings-mapper.test.ts, src/components/shell/settings-host.test.tsx,
            src/lib/theme.test.ts, src/lib/labels.test.ts, workers/brain/test/admin-whoami.test.ts, src/ui/dialog.test.tsx,
            src/app/settings-actions.test.ts, workers/brain/test/admin-people.test.ts,
            src/ui/controls.test.tsx, e2e/workspace-member-flows.spec.ts, e2e/visual.spec.ts

Settings: revoke or restore Support desk
  Path:     Settings, Connectors, Support desk
  Selector: buttons "Revoke" and "Restore" ("Restoring" while it saves), alertdialog "Revoke Support desk?" with buttons "Cancel" and "Revoke Support desk"
  Expected: the row's pill reads Brain's live connector state: Connected, or Revoked (red dot) with the note "Support desk is revoked. Approving a ticket turns it down until you restore it." under the list. Revoke asks first and says what it does: no tickets get created, approving a ticket (new or already waiting) turns it down, tickets already created stay, and restoring later doesn't bring back tickets turned down meanwhile. Restore needs no confirm. Both call Brain's `POST /admin/connectors/state` (admin only, records who revoked it, and writes one audit row per change); the row changes only once Brain accepts, and a failure shows its message under the list. No button where Support desk isn't wired (the demo shows Not connected).
  Covered:  src/components/settings/settings-dialog/settings-dialog.test.tsx, src/components/shell/settings-host.test.tsx,
            src/app/settings-actions.test.ts, workers/brain/test/admin-whoami.test.ts, workers/brain/test/admin-connectors.test.ts,
            workers/brain/test/connector-resume.test.ts

Settings: workspace names
  Path:     Settings, General, Workspace
  Selector: fields "Company name" and "Product name", button "Save names" ("Saving" while it saves)
  Expected: the company name (shown on sign-in, invites, the chat's start and the upload dialog's Everyone note) and the product name (the rail's wordmark and the sign-in logo) come from Brain, `GET /workspace`, which anyone may read, even before sign-in; with nothing saved they're Brightwell and Useful Brain. An admin edits them in the same rows, each field on the right: each is trimmed, 1 to 60 characters with no control or hidden characters, checked as they type and again by Brain (`PUT /admin/workspace`, admin only, refused in the demo with its read-only message). Save is off until a name changes; a saved change shows at once across the app with a "Names saved." toast, and a failure shows its message ("Couldn't save the names. Try again." when the call fails outright), and Save names comes back. Members see both names read-only. A save that changes a name writes one audit row. The log line names the change, never the names. Operations migration 0017 holds one row.
  Covered:  src/components/settings/settings-dialog/settings-dialog.test.tsx, src/app/settings-actions.test.ts,
            src/lib/workspace-branding.test.ts, workers/brain/test/workspace.test.ts,
            workers/brain/test/admin-whoami.test.ts, src/app/shell-data.test.ts, src/components/shell/app-shell.test.tsx,
            src/components/auth/auth-form.test.tsx, src/components/auth/invite-accept-form.test.tsx

Settings: connect GitHub
  Path:     Settings, Connectors, GitHub, Connect (or Manage once connected)
  Selector: fields "Repository", "Branch", "Path prefix", "Fine-grained token"; link "Create a token on GitHub"; buttons "Connect GitHub", "Edit", "Replace token", "Disconnect"
  Expected: the admin enters owner/name, a branch (blank is the default branch), a path prefix (blank is the whole repository), the readers (Departments: Engineering preselected; the same department and role chips as an upload) and a fine-grained token with Contents: Read-only on that one repository. Brain checks the token can read the repository and branch before it stores anything, then stores it encrypted. A rejected token, a missing branch or a rate limit shows one plain message and stores nothing. The status shows the repository, branch, prefix, readers, whether a token is stored and the last sync, never the token. Edits wait while a sync is queued or running; Replace token and Disconnect always work. Disconnect asks first, removes the stored token and says the token keeps working until it's deleted on GitHub; a failed Disconnect closes the confirm so its error shows. Connect, edit, Replace token and Disconnect each write one audit row, never with the token. Not in the demo.
            Connecting is three numbered steps: what to sync, who can read it and the token. "Create a token on GitHub" opens GitHub's own page in a new tab with read-only contents set, and the owner once the repository is typed; the admin picks the repository there.
  Covered:  src/components/settings/github-connector.test.tsx, src/app/settings-actions.test.ts,
            src/lib/connectors/github-client.test.ts, workers/brain/test/admin-github.test.ts,
            workers/brain/test/admin-whoami.test.ts, src/lib/contracts/admin-manage-view.test.ts

Settings: sync GitHub now
  Path:     Settings, Connectors, GitHub
  Selector: button "Sync now" (shows "Syncing" while one is queued or running)
  Expected: only a connected repository offers it. Brain refuses while any draft is open ("Promote or discard the current draft first."), while another sync is queued or running, or without a working token, and writes nothing. Otherwise it copies the repository, branch, prefix and readers onto a queued sync with a two-hour deadline and queues its job. A retried click replays the same sync. The sync opens its own draft with the changed and removed files, which the admin reviews and promotes in Sources. Last sync shows queued, running, synced, no changes or failed; a failed sync also says why, in the words Sources' Past syncs uses (an unknown code shows as itself). Not in the demo.
  Covered:  src/components/settings/github-connector.test.tsx, src/app/settings-actions.test.ts,
            workers/brain/test/admin-github.test.ts, workers/brain/test/admin-whoami.test.ts,
            workers/ingestion/test/connector-sync.test.ts

Settings: connect a Google Drive folder
  Path:     Settings, Connectors, Google Drive, Connect (or Manage once a folder is connected)
  Selector: button "Copy share address", field "Folder link", radiogroup "Who can read these", buttons "Add a folder", "Connect and sync", "Manage <folder>", "Connect again, <folder>"
  Expected: with no folders the panel opens on the form; otherwise it's behind Add a folder. Connecting is three numbered steps: share the folder with the address shown (Copy says "Copied" only once it reached the clipboard), paste its link and pick who can read it. Connect again skips the link. Until the operator adds the key it says "Google Drive isn't set up yet. The operator needs to add its key." and has no form.
            The form takes the link and the readers: Everyone, or departments or roles. Nothing is picked at first and tabbing in picks nothing, so Connect and sync stays off until the admin chooses. It says "Only these people see the files here. Google Drive's own sharing isn't copied." A refused link shows one plain message and keeps what was typed; a connected folder opens on its own view.
            Each connected folder is a row with where it stands ("Up to date", "A draft is ready to promote") and how many files didn't sync, a Connected or Paused pill and Manage. Disconnected folders sit apart and muted; Connect again opens the form with the readers they had. Not in the demo.
  Covered:  src/components/settings/drive-connector.test.tsx, src/components/settings/drive-status.test.ts,
            src/app/settings-actions.test.ts, src/components/settings/settings-dialog/settings-dialog.test.tsx,
            src/components/settings/settings-mapper.test.ts, src/ui/controls.test.tsx

Settings: sync a Google Drive folder
  Path:     Settings, Connectors, Google Drive, Manage
  Selector: buttons "Sync now" ("Syncing" while one is queued or running), "Pause", "Resume" and "Edit readers", link "Open Sources", region "What changed", buttons "Show all <n> files" and "Show fewer"
  Expected: the folder opens with the one thing to know: a queued or running sync (the first one says it can take a few minutes), "Checking the draft" (usually within 5 minutes), "A draft is ready to promote", "The draft can't go live", "The draft was discarded", "Paused", "Sync failed" with its reason, "Waiting for another draft" or "Up to date". What's next in Sources links there. After a failure the share address shows again, since the reason can ask to share the folder.
            Sync now replays the same request after a lost answer. A paused folder offers Resume in its place. Edit readers starts from the current ones and says "Changes apply after the next sync is published."; if someone changed the folder first, nothing is saved and it says so. Last sync shows its result and local time.
            What changed holds the newest sync that changed something: the counts, when, how it ended (published by itself, by an admin, or discarded) and the file names, folded after five. Files that didn't sync each show their reason and a link that opens them in Google Drive in a new tab (https links on docs.google.com or drive.google.com only).
            While a sync runs or a draft is checked the panel reads again every 5 seconds, one read at a time, until it settles or closes. A read that started before a change never undoes it on screen.
            Each file is indexed with its own text, also two Google Docs that share a name and a modified time.
            A file left out because its downloads were off comes in with the next check once they're on.
  Covered:  src/components/settings/drive-connector.test.tsx, src/components/settings/drive-status.test.ts,
            src/app/settings-actions.test.ts, src/lib/drive-href.test.ts,
            src/lib/connectors/drive-listing.test.ts, workers/ingestion/test/drive-sync.test.ts

Settings: publish a Google Drive folder by itself
  Path:     Settings, Connectors, Google Drive, Manage
  Selector: switch "Publish when checks pass", button "Turn on again"
  Expected: off by default. Its line reads "Only for drafts this sync opens. Anything that fails a check waits for you in Sources.", and names who turned it on while it's on. When that person isn't an admin any more it says publishing is paused, and Turn on again puts it under the current admin's name. After a rollback it says publishing by itself is on hold until an admin promotes a draft. A change made from an older view changes nothing and shows the folder as it is now.
  Covered:  src/components/settings/drive-connector.test.tsx, src/app/settings-actions.test.ts

Settings: disconnect a Google Drive folder
  Path:     Settings, Connectors, Google Drive, Manage, Disconnect
  Selector: button "Disconnect", then button "Connect again" and link "Open Sources"
  Expected: the last row of the folder's settings says what happens: syncing stops and the documents already synced (with their count) stay live until an admin deletes them in Sources. One click disconnects, with no question, since Connect again undoes it. The folder then says how many documents are still live and links to Sources, and the list shows it under Disconnected. If its last draft is still open, it says to promote or discard that in Sources instead. Connect again is refused with a plain message while the old sync is still stopping.
  Covered:  src/components/settings/drive-connector.test.tsx, src/components/settings/drive-status.test.ts
