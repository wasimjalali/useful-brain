# Sign-in and invites

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

No Playwright spec yet. The CI stack signs everyone in through the demo, so these flows need session identity on a deployed stack: the write-flow specs on the preview will cover sign-in and invites (#83, PR 6).

Auth: sign in
  Path:     /login (session identity mode)
  Selector: labels "Email" and "Password", button "Sign in", role "alert"
  Expected: a valid account gets an HttpOnly session cookie and lands in the workspace; a wrong password gets a generic error. A removed account gets the same error as an unknown one, and any session it still holds gets 401 (Access sign-in refuses it too). The page names the workspace ("Sign in to <company>", the product name by the logo, the company name in the footer) from Brain's `GET /workspace`. The password's reveal button ("Show password", then "Hide password") shows or hides it, here and on invite accept.
  Covered:  src/components/auth/auth-form.test.tsx, src/ui/controls.test.tsx, workers/brain/test/session-auth.test.ts,
            src/lib/auth/session-cookie.test.ts, src/lib/auth/password.test.ts, workers/brain/test/identity.test.ts

Auth: invite only
  Path:     /login
  Selector: text "No account yet? Ask your admin for an invite."
  Expected: there is no public signup. Sign-in has no "Create account" link, `/signup` doesn't exist and Brain has no signup route: `POST /auth/signup` is refused (401 in session mode) and creates no account. Accounts come only from admin invites.
  Covered:  src/components/auth/auth-form.test.tsx, workers/brain/test/session-auth.test.ts

Auth: accept an invite
  Path:     /invite/<token>
  Selector: labels "Name" and "Password", button "Create account"
  Expected: a single-use, expiring invite creates the account with the invited role and department; a used, expired, revoked or replaced token is refused. The page names the workspace's product and company like sign-in.
  Covered:  src/components/auth/invite-accept-form.test.tsx, workers/brain/test/invites.test.ts,
            workers/brain/test/admin-people.test.ts

Auth: sign out
  Path:     the settings dialog
  Selector: button "Sign out"
  Expected: the session ends and the person returns to sign-in.
  Covered:  src/components/settings/settings-dialog/settings-dialog.test.tsx, src/components/shell/settings-host.test.tsx
