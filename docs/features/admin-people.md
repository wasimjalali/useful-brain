# Admin: People and View as

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

People: list people and groups
  Path:     /admin/people
  Expected: each person's role (admin or member), department, last active and readable count (with a "Documents readable" bar that reads "31 of 62"); the admin role adds no read rights, and the page's header says so.
  Covered:  src/components/admin/people/people.test.tsx, src/components/admin/people/people-mappers.test.ts,
            workers/brain/test/admin-people.test.ts, e2e/admin.spec.ts, e2e/visual.spec.ts

People: invite someone
  Selector: button "Create invite", label "Email", button "Copy"
  Expected: a single-use link that expires in 7 days; an email with an account or an open invite is refused. A refused invite shows why (the demo: "Changes are turned off in this demo.").
  Covered:  src/components/admin/people/people.test.tsx, workers/brain/test/invites.test.ts, e2e/admin.spec.ts

People: View as
  Path:     a person's row, View as
  Expected: chat answers with that person's grants, resolved on the server; each use is audited; nothing persists.
  Covered:  src/components/admin/people/people-workspace.test.tsx, workers/brain/test/assume-principal.test.ts,
            workers/brain/test/view-as-audit-id.test.ts, e2e/admin.spec.ts
