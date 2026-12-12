# Settings

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Settings: open the dialog
  Path:     the rail's account menu, or /chat?settings=1
  Selector: navigation "Settings sections" (buttons "Appearance", "Account", "Model and retrieval", "Connectors"), navigation "Breadcrumb"
  Expected: account, theme (light, dark, system), the active generation and readable count; admins also see models, retrieval profile and connectors, members never call the admin endpoints. The answer model is the one Brain's chat backend runs, by its real name with its id below (DeepSeek V4.1 Flash on Workers AI today, Gemini 3.8 Flash once `CHAT_BACKEND` is `vertex-gateway`); the demo shows its script. Laid out as shadcn's sidebar in a dialog: the base Sidebar as the section nav (the picked one has aria-current), a "Settings > section" breadcrumb whose last crumb is the section's heading, and every setting as a base Item row with its title and one-line description on the left and its control or value on the right. The window opens 96px from the top and grows to fit the section. A new section is one more nav entry. In Connectors, only a connector Brain wires gets a button (GitHub, outside the demo: Connect, or Manage once set up, which opens its panel); the rest show their status.
  Covered:  src/components/settings/settings-dialog/settings-dialog.test.tsx,
            src/components/settings/settings-mapper.test.ts, src/components/shell/settings-host.test.tsx,
            src/lib/theme.test.ts, src/lib/labels.test.ts, workers/brain/test/admin-whoami.test.ts,
            e2e/workspace-member-flows.spec.ts, e2e/visual.spec.ts

Settings: connect GitHub
  Path:     Settings, Connectors, GitHub, Connect (or Manage once connected)
  Selector: fields "Repository", "Branch", "Path prefix", "Fine-grained token"; buttons "Connect GitHub", "Edit", "Replace token", "Disconnect"
  Expected: the admin enters owner/name, a branch (blank is the default branch), a path prefix (blank is the whole repository), the readers (Departments: Engineering preselected) and a fine-grained token with Contents: Read-only on that one repository. Brain checks the token can read the repository and branch before it stores anything, then stores it encrypted. A rejected token, a missing branch or a rate limit shows one plain message and stores nothing. The status shows the repository, branch, prefix, readers, whether a token is stored and the last sync, never the token. Edits wait while a sync is queued or running; Replace token and Disconnect always work. Disconnect asks first, removes the stored token and says the token keeps working until it's deleted on GitHub. Not in the demo.
  Covered:  src/components/settings/github-connector.test.tsx, src/app/settings-actions.test.ts,
            src/lib/connectors/github-client.test.ts, workers/brain/test/admin-github.test.ts,
            workers/brain/test/admin-whoami.test.ts

Settings: sync GitHub now
  Path:     Settings, Connectors, GitHub
  Selector: button "Sync now" (shows "Syncing" while one is queued or running)
  Expected: only a connected repository offers it. Brain refuses while any draft is open ("Promote or discard the current draft first."), while another sync is queued or running, or without a working token, and writes nothing. Otherwise it copies the repository, branch, prefix and readers onto a queued sync with a two-hour deadline and queues its job. A retried click replays the same sync. The sync opens its own draft with the changed and removed files, which the admin reviews and promotes in Sources. Last sync shows queued, running, synced, no changes or failed. Not in the demo.
  Covered:  src/components/settings/github-connector.test.tsx, src/app/settings-actions.test.ts,
            workers/brain/test/admin-github.test.ts, workers/brain/test/admin-whoami.test.ts,
            workers/ingestion/test/connector-sync.test.ts
