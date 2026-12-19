# Admin: People and View as

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Every People change below is admin only (members get 403), refused in the demo, and written in one D1 batch with exactly one `admin_audit` row (`src/lib/store/admin-audit.ts`). The guards run in SQL inside that batch: the acting admin must still be an enabled admin, nobody changes their own role or removes themselves, and the last enabled admin can't be demoted or removed. Roles are re-read on every request, so a change applies on the person's next request.

People: list people and groups
  Path:     /admin/people
  Expected: each person's role (admin or member), every department, last active and readable count (with a "Documents readable" bar that reads "31 of 62"); the admin role adds no read rights, and the page's header says so. Your own row is tagged "You". Removed people stay listed, dimmed and tagged "Removed", after everyone else; group counts leave them out. The list shows at most 200 people; past that a notice says how many more aren't shown.
  Covered:  src/components/admin/people/people.test.tsx, src/components/admin/people/people-mappers.test.ts,
            src/components/admin/admin-table-weight.test.tsx, workers/brain/test/admin-people.test.ts, e2e/admin.spec.ts,
            e2e/visual.spec.ts

People: change someone's role
  Selector: combobox "Role for <name>"
  Expected: Admin or Member on every row but your own and removed people's. It opens like any select (a click, Enter, Space or the arrow keys) and starts on the current role; a letter opens it on the role that letter starts, and only picking an option changes the role. Escape closes it and returns focus to it. Removing admin asks first ("Remove <first>'s admin role?"); granting it doesn't. Granting admin leaves what they can read unchanged. A refusal shows above the table (the last admin, yourself, a removed person); a change whose call fails (offline, a deploy) says "Couldn't save the change. Try again." there too.
  Covered:  src/components/admin/people/people-workspace.test.tsx, src/components/admin/people/role-select.test.tsx,
            workers/brain/test/admin-people.test.ts, e2e/admin.spec.ts

People: edit access
  Selector: button "Edit access for <name>", groups "Departments" and "Roles", button "Save access"
  Expected: pick any departments and read roles from the one access vocabulary (`src/lib/contracts/people.ts`); saving replaces both lists and keeps admin as it is. Their whoami, readable count and answers change on their next request. Admin and unknown names are refused.
  Covered:  src/components/admin/people/people-workspace.test.tsx, workers/brain/test/admin-people.test.ts

People: remove and re-enable
  Selector: button "Remove <name>", then "Remove"; button "Re-enable <name>"
  Expected: Remove asks first ("<first> loses access. Past chats and activity stay."), never offered on your own row. A removed person can't sign in (the same error as an unknown account) and their live sessions end at once. Their grants, chats and activity stay, so Re-enable restores them as they were.
  Covered:  src/components/admin/people/people-workspace.test.tsx, src/components/admin/people/people.test.tsx,
            workers/brain/test/admin-people.test.ts, workers/brain/test/session-auth.test.ts

People: invite someone
  Selector: button "Invite people", label "Email", comboboxes "Role" and "Department", button "Create invite", button "Copy"
  Expected: a single-use link that expires in 7 days, for any read role (never admin: make them an admin once they join) and any department. An email with an account or an open invite is refused. A refused invite shows why (the demo: "Changes are turned off in this demo.").
  Covered:  src/components/admin/people/people.test.tsx, src/components/admin/people/people-workspace.test.tsx,
            workers/brain/test/invites.test.ts, workers/brain/test/admin-people.test.ts, e2e/admin.spec.ts

People: open invites
  Selector: rows tagged "Invited", buttons "New link for <email>" and "Revoke invite for <email>"
  Expected: each open invite shows its email, role, department, expiry and who sent it. Only a hash of a link is stored, so a link can't be shown twice: New link replaces the invite with a fresh one (same email, role and department, a new 7-day expiry) and the old link stops working. Revoke asks first; a revoked invite can't be accepted, and an accepted one can't be revoked.
  Covered:  src/components/admin/people/people.test.tsx, src/components/admin/people/people-workspace.test.tsx,
            workers/brain/test/admin-people.test.ts

People: View as
  Path:     a person's row, View as
  Expected: chat answers with that person's grants, resolved on the server; each use is audited; nothing persists.
  Covered:  src/components/admin/people/people-workspace.test.tsx, workers/brain/test/assume-principal.test.ts,
            workers/brain/test/view-as-audit-id.test.ts, e2e/admin.spec.ts

Gaps: no browser flow drives these changes yet. The demo refuses them, so they wait on the preview write-flow specs (#83). The audit trail has no screen yet.
