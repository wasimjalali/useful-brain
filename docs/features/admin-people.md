# Admin: People and View as

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Every People change below is admin only (members get 403), refused in the demo, and written in one D1 batch with exactly one `admin_audit` row (`src/lib/store/admin-audit.ts`). The guards run in SQL inside that batch: the acting admin must still be an enabled admin, nobody changes their own role or removes themselves, and the last enabled admin can't be demoted or removed. Roles are re-read on every request, so a change applies on the person's next request.

People: list people and groups
  Path:     /admin/people
  Selector: searchbox "Search name, email or department", radio group "Filter by role" (Everyone, Admins), button "Load more"
  Expected: the page opens with how many people can sign in, then how many are admins, the open invites and when the next one expires. The table shows each person's role (admin or member), every department, last active and what they can read ("31 of 62", of the live shared documents); the admin role adds no read rights, and the page's header says so. Neither number includes private documents, for anyone, so someone who reads every shared one shows "62 of 62", the count is the one View as shows, and nothing says who has some; the header says that too. Your own row is tagged "You".
            Removed people stay listed, dimmed and tagged "Removed", after everyone else; group counts leave them out. Groups are Everyone, each department and each document-reader role, by name ("HR", "IT admins"), with the raw rule beside it. Under about 1024px of table width the role sits under the department, so names and emails keep room. The list comes 50 at a time: "Showing 50 of 149. Search to find anyone else." with Load more. Search (name, email or department) ignores case and accents ("elodie" and "élodie" both find "Élodie") and asks the server, so it reaches everyone, and so does Admins, which lists only enabled admins; matches among the loaded rows show at once, and a change to a searched row leaves the search on show, up to date. A failed load offers a retry.
            When the session has ended, the page, a window or a refused change says "Your session has ended. Sign in to continue." with Sign in, which comes back here.
  Covered:  src/components/admin/people/people.test.tsx, src/components/admin/people/people-mappers.test.ts,
            src/components/admin/admin-table-weight.test.tsx, workers/brain/test/admin-people.test.ts,
            workers/brain/test/readable-counts.test.ts, e2e/admin.spec.ts, e2e/visual.spec.ts,
            src/components/admin/people/people-workspace.test.tsx,
            src/components/admin/people/people-search.test.tsx, src/app/api/admin/people/route.test.ts,
            src/components/admin/admin-table-columns.test.tsx

People: change someone's role
  Selector: button "More for <name>", menu item "Make admin" or "Remove admin role"
  Expected: the role reads as text on each row; a row's actions (View as and More) show while it's hovered or has focus. More changes the role on every row but your own and removed people's. Removing admin asks first ("Remove <first>'s admin role?", which ends "Open invites and reset links they made close too."); granting it doesn't. Granting admin leaves what they can read unchanged. A refusal shows above the table (the last admin, yourself, a removed person); a change whose call fails (offline, a deploy) says "Couldn't save the change. Try again." there too.
  Covered:  src/components/admin/people/people-workspace.test.tsx, workers/brain/test/admin-people.test.ts

People: edit access
  Selector: button "More for <name>", menu item "Edit access", groups "Departments" and "Roles", button "Save access"
  Expected: pick any departments and read roles from the one access vocabulary (`src/lib/contracts/people.ts`); saving replaces both lists and keeps admin as it is. Their whoami, readable count and answers change on their next request. Admin and unknown names are refused.
  Covered:  src/components/admin/people/people-workspace.test.tsx, workers/brain/test/admin-people.test.ts

People: remove and re-enable
  Selector: button "More for <name>", menu item "Remove", then "Remove"; button "Re-enable <name>"
  Expected: Remove asks first ("<first> loses access. Past chats and activity stay. Open invites and reset links they made close too."), never offered on your own row. A removed person can't sign in (the same error as an unknown account) and their live sessions end at once. The emails on those closed invites can be invited again. Their grants, chats and activity stay, so Re-enable restores them as they were, except that apps they had connected (Claude, ChatGPT) stay disconnected and closed invites stay closed.
  Covered:  src/components/admin/people/people-workspace.test.tsx, src/components/admin/people/people.test.tsx,
            workers/brain/test/admin-people.test.ts, workers/brain/test/session-auth.test.ts

People: erase a removed person's data
  Selector: button "More for <name>" on a removed person, menu item "Erase data", alertdialog "Erase <name>'s data?", button "Erase data"
  Expected: only for someone who was removed. It asks once, with the person's email, says what goes and what stays, and can't be undone. While it runs the confirm can't be closed. Their name, email and sign-in go at once, and so do their connected apps, reset links and question counts; they leave the list. Their chats go in steps: 500 with the click, the rest by the scheduled job every 5 minutes, and until then those read "Removed person" in Activity. The message under the page says which: "Data erased." or "Name and sign-in erased. Their last chats go in the next minutes."
            What stays has no name: Activity's admin changes, Sources history, evals and tickets say "Removed person", or "someone" when a change was about them. A ticket's text keeps its words except their name and email. Private documents they own stay in the corpus, closed to everyone. They can't be re-enabled. The same email can be invited again, as a new person with nothing of the old one.
            Overview counts fewer questions, answers, votes and tokens for the days they asked. To fix loses their questions, votes and requests, and one that only they asked goes. A fix that waits in a draft stays when someone else needs it, and a dismissed question stays dismissed when someone else asked it too. Eval runs they started stay as they were. The company's daily question limit gets their questions of today back.
            Text about them in documents, or in someone else's chat, isn't theirs and stays. The decision is [0033](../decisions/0033-erase-a-person-and-keep-chats-for.md).
  Covered:  workers/brain/test/erase-person.test.ts, src/components/admin/people/people-workspace.test.tsx,
            src/components/admin/people/people.test.tsx

People: make a password reset link
  Selector: button "More for <name>", menu item "Make reset link", dialog "Reset link for <name>" with field "Reset link", buttons "Copy" and "Done"
  Expected: for someone who forgot their password. The link shows once, for the admin to pass on, and says it works once, for 24 hours. It replaces an older one. Whoever has the link can set the password and sign in as that person, so it goes only to them. Their password, sessions and connected apps stay as they are until it's used ([sign-in](auth.md)). Then the old password stops working, which is how the person notices a reset they didn't ask for. Not offered on your own row (change your own in Settings, Account) or a removed person's, and Brain refuses both. Any admin can make one for another admin. Making one is a line in Activity ("made a password reset link for Priya Shah"), and so is using it ("A password reset link for Priya Shah was used. Wasim made it."), never with the link. It can't say who used it: whoever has the link can.
  Covered:  src/components/admin/people/people-workspace.test.tsx, src/components/admin/people/people.test.tsx,
            src/app/admin-people-actions.test.ts, workers/brain/test/passwords.test.ts, workers/brain/test/admin-people.test.ts

People: invite someone
  Path:     /admin/people, Invite people, or Invite people in the [account menu](shell.md) (`/admin/people?invite=1`, which opens the window; closing it takes that out of the address)
  Selector: button "Invite people", label "Email", comboboxes "Role" and "Department", button "Create invite", button "Copy"
  Expected: a single-use link that expires in 7 days, for any read role (never admin: make them an admin once they join) and any department. An email with an account or an open invite is refused. A refused invite shows why (the demo: "Changes are turned off in this demo.").
  Covered:  src/components/admin/people/people.test.tsx, src/components/admin/people/people-workspace.test.tsx,
            workers/brain/test/invites.test.ts, workers/brain/test/admin-people.test.ts, e2e/admin.spec.ts

People: open invites
  Selector: region "Waiting to join", buttons "Show N more", "New link for <email>" and "Revoke invite for <email>"
  Expected: open invites have their own list above the people, the one that expires first on top, five until Show N more; the People tab doesn't count them. An expiry within two days is marked. Each open invite shows its email, role, department, expiry and who sent it. Only a hash of a link is stored, so a link can't be shown twice: New link replaces the invite with a fresh one (same email, role and department, a new 7-day expiry) and the old link stops working. Revoke asks first; a revoked invite can't be accepted, and an accepted one can't be revoked.
            Someone who never joined is forgotten by itself: 30 days after their last invite expired or was revoked, their address is gone, and Activity's lines about it say "someone".
  Covered:  src/components/admin/people/people.test.tsx, src/components/admin/people/people-workspace.test.tsx,
            workers/brain/test/admin-people.test.ts, workers/brain/test/ended-invites.test.ts

People: View as
  Path:     a person's row, View as
  Expected: chat answers with that person's grants, resolved on the server; each use is audited; nothing persists.
            Private documents aren't part of it: not the person's, and not the admin's own, also when they view as themselves. That holds for the search, the answer and its passages, titles, live steps and counts. Asking about one private document answers like one that doesn't exist. The page's header says it once, for everyone; nothing says that something was left out for this person.
  Covered:  src/components/admin/people/people-workspace.test.tsx, workers/brain/test/assume-principal.test.ts,
            workers/brain/test/view-as-private.test.ts,
            workers/brain/test/view-as-audit-id.test.ts, e2e/admin.spec.ts

Gaps: no browser flow drives these changes yet. The demo refuses them, so they wait on the write-flow specs (#150). Activity's Admin changes shows each one ([Activity](admin-activity.md)).
