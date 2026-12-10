# Settings

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Settings: open the dialog
  Path:     the rail's account menu, or /chat?settings=1
  Selector: navigation "Settings sections" (buttons "Appearance", "Account", "Model and retrieval", "Connectors"), navigation "Breadcrumb"
  Expected: account, theme (light, dark, system), the active generation and readable count; admins also see models, retrieval profile and connectors, members never call the admin endpoints. Laid out as shadcn's sidebar in a dialog: the base Sidebar as the section nav (the picked one has aria-current), a "Settings > section" breadcrumb whose last crumb is the section's heading, and every setting as a base Item row with its title and one-line description on the left and its control or value on the right. The window opens 96px from the top and grows to fit the section. A new section is one more nav entry.
  Covered:  src/components/settings/settings-dialog/settings-dialog.test.tsx,
            src/components/settings/settings-mapper.test.ts, src/components/shell/settings-host.test.tsx,
            src/lib/theme.test.ts, workers/brain/test/admin-whoami.test.ts
