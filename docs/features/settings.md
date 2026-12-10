# Settings

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Settings: open the dialog
  Path:     the rail's account menu, or /chat?settings=1
  Selector: buttons "Model and retrieval", "Connectors"
  Expected: account, theme (light, dark, system), the active generation and readable count; admins also see models, retrieval profile and connectors, members never call the admin endpoints.
  Covered:  src/components/settings/settings-dialog/settings-dialog.test.tsx,
            src/components/settings/settings-mapper.test.ts, src/components/shell/settings-host.test.tsx,
            src/lib/theme.test.ts, workers/brain/test/admin-whoami.test.ts,
            e2e/workspace-member-flows.spec.ts
