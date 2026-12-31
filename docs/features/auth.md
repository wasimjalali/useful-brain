# Sign-in, invites and passwords

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

The Playwright suite only checks that a signed-out link asks for sign-in with the way back. The CI stack signs everyone in through the demo, so these flows need session identity on a deployed stack: the write-flow specs will cover sign-in and invites (#150).

Auth: sign in
  Path:     /login (session identity mode)
  Selector: labels "Email" and "Password", button "Sign in" ("Signing in" while it runs), role "alert"
  Expected: a valid account gets an HttpOnly session cookie and lands in the workspace, or back on the page whose link they opened: a chat, the Library, a ticket or an admin page, with its open document, citation, section, filters and settings (the table in `src/lib/auth/return-path.ts` names every page and parameter). So does someone whose session ended while the app was open, from the chat's "Sign in" button or any page that goes to sign-in. Where only an error shows (the Library, search, Settings, the document reader), reloading the page leads to sign-in and back. Anything else in the address is dropped, View as too, and a return address the app didn't build goes home. What they can't read looks the same as what doesn't exist, before and after sign-in.
            A wrong password gets a generic error. An empty email or password is asked for without calling the server. A dropped connection and a fault on our side each say so instead, and after any failure focus is on the password. Sign-in takes the same steps for every email, so a removed account gets the same error as an unknown one, and any session it still holds gets 401. The page names the workspace ("Sign in to <company>", the product name by the logo, the company name in the footer) from Brain's `GET /workspace`; if Brain can't be reached, it still renders with the default names and logs the failed read once.
            Until an admin names the company, nothing is made up: "Sign in to <product name>" and no name in the footer, and an invite and Connect this app say "your company". Beside the form, staging shows an answer from our made-up company's documents; a company's own install (`RUNTIME_ENV=production`) shows how answers and citations work instead.
            On staging, Turnstile runs invisibly and Sign in stays disabled until it gives a token; a failed check says "We couldn't check that you're not a bot", more than 10 attempts a minute from one IP get "Too many attempts", and the token is reset after every failed try. The password's reveal button ("Show password", then "Hide password") shows or hides it, here and on invite accept.
  Covered:  src/app/company-install.test.tsx, src/components/auth/auth-form.test.tsx, src/ui/controls.test.tsx, workers/brain/test/session-auth.test.ts,
            src/lib/auth/session-cookie.test.ts, src/lib/auth/password.test.ts, workers/brain/test/identity.test.ts,
            src/lib/auth/sign-in-guard.test.ts, src/app/api/auth/guarded-routes.test.ts, src/lib/cf/wrangler-config.test.ts,
            src/app/login/page.test.tsx, src/app/auth-branding.test.ts, src/lib/auth/return-path.test.ts,
            src/app/shell-data.test.ts, src/proxy.test.ts, src/app/links-survive-sign-in.test.tsx, e2e/signed-out-links.spec.ts,
            workers/brain/test/documents.test.ts

Auth: connect an app
  Path:     /oauth/authorize, opened by Claude, ChatGPT or another app
  Selector: heading "Connect this app?", buttons "Connect app" ("Connecting" while it runs) and "Cancel"
  Expected: a signed-out person signs in first and comes back to the same request; apart from the app's own pages, sign-in returns nowhere else. The page shows the app's name, who publishes it or that the name can't be checked, the host it goes back to (with a warning for an app on this computer), the account, what the app can do and that the text it opens goes to the app's company. Nothing is connected until Connect app, every time. Cancel goes back to the app with a refusal. A request that isn't valid, or arrives while it's off, says so and never sends anyone on. Another site can't frame the page or answer for the person, and an answer from another account than the one shown is refused.
  Covered:  src/app/oauth/authorize/page.test.tsx, src/app/api/connected-apps/decision/route.test.ts, src/proxy.test.ts,
            src/lib/auth/return-path.test.ts, src/components/auth/auth-form.test.tsx, workers/brain/test/connected-apps.test.ts

Auth: invite only
  Path:     /login
  Selector: texts "No account yet? Ask your admin for an invite." and "Forgot your password? Ask your admin for a reset link."
  Expected: there is no public signup. Sign-in has no "Create account" link, `/signup` doesn't exist and Brain has no signup route: `POST /auth/signup` is refused (401 in session mode) and creates no account. Accounts come only from admin invites, and the first admin's from the operator's link (below). The app sends no email, so a forgotten password is a reset link from an admin too.
  Covered:  src/components/auth/auth-form.test.tsx, workers/brain/test/session-auth.test.ts

Auth: a dead invite link
  Path:     /invite/<token>
  Selector: headings "This invite link is no longer valid" and "We couldn't check this invite link"
  Expected: opening a used, expired, revoked, replaced or made-up link says it's no longer valid and to ask the admin for a new one, with no form; all of them read the same. Opening and using a link count against the links' own per-IP limit, 120 a minute, so an office of 50 can join at once and wrong passwords use up none of it. Past it the page says "Too many attempts" and never that the link is dead. A check that fails says it couldn't check and to reload; if Brain can't be reached for the workspace names too, the notice still shows with the default names. Opening a good link doesn't use it up.
  Covered:  src/app/invite/[token]/page.test.tsx, src/app/auth-branding.test.ts, workers/brain/test/invites.test.ts,
            workers/brain/test/demo-mode.test.ts, e2e/workspace-member-flows.spec.ts

Auth: accept an invite
  Path:     /invite/<token>
  Selector: labels "Name" and "Password" (described by "At least 12 characters"), button "Create account" ("Creating account" while it runs), role "alert"
  Expected: a single-use, expiring invite creates the account with the invited role and department; the password needs at least 12 characters, said under the field before typing and checked before anything is sent, and staging runs the same Turnstile check as sign-in, and the links' per-IP limit; a used, expired, revoked or replaced token is refused with "This invite link is no longer valid.", which a dropped connection or a fault on our side never says. The page names the workspace's product and company like sign-in.
  Covered:  src/components/auth/invite-accept-form.test.tsx, src/lib/auth/session-account.test.ts, workers/brain/test/invites.test.ts,
            workers/brain/test/admin-people.test.ts

Auth: use a password reset link
  Path:     /reset/<token>
  Selector: heading "Choose a new password", labels "Email" (read-only) and "New password", button "Save password" ("Saving" while it runs), then heading "Your password is changed" and button "Go to sign-in"; headings "This reset link is no longer valid" and "We couldn't check this reset link"
  Expected: works once, for 24 hours, under the invite's password rules, Turnstile check and per-IP limit (the one all links share). An open link's page says whose account it is, in a field password managers read. Saving ends every session the person has, disconnects every app they connected (Claude, ChatGPT), lifts a sign-in lockout and signs nobody in: they sign in with the new password. An app they had approved but not used yet doesn't start either. Role, departments and a removal stay as they were. A used, expired, replaced or made-up link, a removed person's, and one whose admin was demoted or removed all read the same, with no form and no email. Of two uses at once, one wins. A use is a line in Activity, with whose link it was. Opening a link doesn't use it up. Closed in the demo.
  Covered:  src/app/reset/[token]/page.test.tsx, src/components/auth/reset-password-form.test.tsx, workers/brain/test/passwords.test.ts, workers/brain/test/connected-apps.test.ts,
            src/app/api/auth/guarded-routes.test.ts, workers/brain/test/demo-mode.test.ts

Auth: the first admin, and a locked-out one
  Path:     a terminal on the company's own machine: `npm run admin:link` (docs/runbooks/operations.md, "The first admin")
  Expected: `first` prints a one-time invite link that makes an admin with the Standard role and no department. It refuses while an admin can sign in, and the link itself dies if one appears before it's used. `reset` prints a reset link for an existing admin's email. Both last 24 hours, replace an older one, are in Activity as "Operator script" and are the only way to make an admin from a link. It never runs in CI, into a file or for the demo, and only the link's hash leaves the machine.
  Covered:  workers/brain/test/first-admin.test.ts, scripts/admin-link.test.ts

Auth: sign out
  Path:     the settings dialog
  Selector: button "Sign out"
  Expected: the session ends and the person returns to sign-in on a freshly loaded page, so nothing the tab kept outlives the session. Signing in there goes home, never to the page the last person left. If the call never reaches the server (offline), the toast "Couldn't sign out. Try again." says so and the person stays signed in.
  Covered:  src/components/settings/settings-dialog/settings-dialog.test.tsx, src/components/shell/settings-host.test.tsx,
            src/components/shell/app-shell.test.tsx
