# 0012: Staging's own sign-in is the only wall: no Cloudflare Access, a Turnstile and per-IP guard instead

Date: 2026-12-19. Status: built (#216). Lane 4, asked for by Wasim on 2026-12-19: remove Cloudflare Access, keep the app's own sign-in page, add Turnstile, a 12-character password minimum and, if cheap, a per-IP limit; no two-factor.

## Context

Staging had two logins in a row: Cloudflare Access (a one-time PIN to an allow-listed email, on Cloudflare's page) and then the app's own email and password. Access only proves an email and gives no role, so the app's sign-in was always needed for roles, departments and document access; Access was added on 2026-12-10, when staging got its public host, to keep strangers off a deployment that runs paid models. Two walls was confusing, and Access's page can't take the app's design. Public signup was already gone (#214): accounts come only from admin invites.

## Decision

- **No Access application on `brain-app.usefulbuild.com`.** Its two applications (`useful-brain-staging` and the `/api/health` bypass) and its service token are deleted once this ships.
- **A sign-in guard in the web Worker** (`src/lib/auth/sign-in-guard.ts`) on `POST /api/auth/login` and `POST /api/auth/invite`, before Brain sees the request:
  1. a per-IP limit with the Workers rate limiting binding `AUTH_IP_LIMIT` (10 a minute, keyed on `cf-connecting-ip`), so a bot spraying passwords across many emails is stopped even though Brain's lockout counts per email. Invite and reset links count against their own, `LINK_IP_LIMIT` (120 a minute, changed 2026-12-31, #630): a link's token can't be guessed, and an office of 50 joining together shares one address;
  2. Cloudflare Turnstile (widget `useful-brain-staging-auth`, managed, `interaction-only`): the token is checked with Siteverify, which must say `success`, the surface's action (`login` or `invite`) and the host `brain-app.usefulbuild.com`. A missing, failed, replayed or foreign token gets 403; Siteverify down gets 503.
- **All or nothing configuration.** The guard is off only when none of its values exist (local dev, tests, the e2e stack). Some but not all fails closed with 503. `wrangler-config.test.ts` pins staging's site key, host and limit; the deploy fails for staging without `TURNSTILE_SECRET_KEY`.
- **New passwords need 12 characters** (`src/lib/auth/password-rules.ts`). Sign-in doesn't check length, so older passwords keep working.
- **No two-factor**, by Wasim's call.

## What follows

Anyone can reach the sign-in page now. What stands between them and the app: invite-only accounts, PBKDF2 password hashes, Brain's per-email lockout, the per-IP limit and Turnstile. A scripted browser on staging (a future staging E2E or QA run) has to pass Turnstile like a person; give automation a separate widget or Cloudflare's test keys on a non-staging host rather than weakening staging's.
