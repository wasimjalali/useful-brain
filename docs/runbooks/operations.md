# Operations runbook

Written for our own staging, which holds made-up data only. **On a company's own install** (set up with [install.md](../install.md)) these sections apply, with `production` where they say `staging`: The first admin, Health alerts, Vectorize inventory secrets, Google Drive service account, Connector token key pair, Dictation's speech model and Revoking an action connector.

CI deploys every environment (decision 0005, `docs/ci.md`): it applies the D1 migrations, then deploys Brain, Ingestion and web from one commit. Nobody runs `wrangler deploy` from a laptop. Where a step below says a change ships, it means merging it and letting that deploy run.

## Operator identity

- Local: `IDENTITY_MODE=loopback` on `127.0.0.1` with `LOOPBACK_RUNTIME=true`. A signed-in session cookie, if present, wins over the loopback operator.
- Staging: `IDENTITY_MODE=session` with the sign-in guard (below). Never enable loopback on a deployed URL.
- Email/password accounts live in operations D1 (`auth_users`, `auth_sessions`). Cookie name is `usefulbrain.session`.
- There is no public signup. Every account comes from a single-use invite an admin issues from People (`/invite/<token>`).
- An admin's invite never grants admin. Once someone has joined, an admin makes them one in People (More, Make admin).
- The first admin, and an admin who is locked out: "The first admin" below.
- Someone else forgot their password: an admin opens People, More, Make reset link, and passes the link on. The app sends no email. Whoever has the link can set the password and sign in as that person, so send it only to them. Making one and using one are each a line in Activity, and the person notices a reset they didn't ask for because their old password stops working.
- Cloudflare Access JWT is optional demonstration code, not a launch gate.

## The first admin

One script makes a one-time link: for the first admin of an install that has none, or for an admin who can't get in when no other admin can help. Run it from your own copy of the repo, on your own machine, in a terminal. It refuses to run in CI, or when its output goes anywhere but a terminal, because the link opens an admin's account. The database only ever gets the link's hash.

**Before you start:** the install has been deployed once, so its database has its tables. Then, in the repo's folder:

```sh
npm ci
npx wrangler login
```

Sign in to the Cloudflare account the install runs in. If your login reaches more than one Cloudflare account, put `CLOUDFLARE_ACCOUNT_ID=<the install's account id>` in front of the commands below.

**The first admin of an empty install:**

```sh
npm run admin:link -- first ana@example.com --url https://brain.example.com
```

1. Use the person's own email and the app's own address.
2. Open the link it prints, or give it only to that person. It works once, for 24 hours.
3. They pick a name and a password and are signed in as an admin.
4. They start with no department. They can give themselves one in People, on their own row: More, Edit access. Being an admin doesn't let them read any more documents.
5. They invite everyone else from People.

It refuses when an admin can already sign in. Running it again replaces the last link, so a typo in the email is fixed by running it again.

**An admin who is locked out:**

```sh
npm run admin:link -- reset ana@example.com --url https://brain.example.com
```

It takes the email of an existing admin who hasn't been removed, and prints a link that sets a new password. Whoever has it can sign in as that admin, so it goes only to them. Using it signs them out everywhere and disconnects their connected apps. Nothing changes until then. When another admin can still sign in, they can make the same link in People.

Both runs are lines in Activity's admin changes, made by "Operator script". Anyone who can run Wrangler on the install's Cloudflare account can do this, so keep that account's access as tight as an admin's. Both commands run against `production`; `--env staging` is for our own staging.

## Staging surfaces

- Web: `https://brain-staging.usefulbuild.com`, the `useful-brain-staging` Worker's custom domain (`routes` in `wrangler.jsonc`, so every CI deploy keeps it). `workers.dev` is off, so the host is the only way in. Before build loop 6 it was `brain-app.usefulbuild.com`, which older decisions and eval results still name.
- No Cloudflare Access (decision 0012): the app's own sign-in is the only wall. The web Worker's sign-in guard (`src/lib/auth/sign-in-guard.ts`) runs on sign-in, invite accept and reset links: a per-IP limit (`AUTH_IP_LIMIT`, 10 passwords a minute, and `LINK_IP_LIMIT`, 120 uses of an invite or reset link a minute; not yet seen tripping live) and then Cloudflare Turnstile, checked with Siteverify. Brain still locks an email after 5 wrong passwords in 15 minutes.
- Turnstile: the widget `useful-brain-staging-auth` (managed, invisible unless Cloudflare needs a click). Its site key is a var in `wrangler.jsonc`; its secret is the `staging` Environment's `TURNSTILE_SECRET_KEY`, which the deploy hands to the web Worker and requires. To rotate it, rotate the widget's secret (`wrangler turnstile widget rotate-secret`), pipe the new one into `gh secret set TURNSTILE_SECRET_KEY --env staging` and let a deploy run; never paste it anywhere.
- New passwords need at least 12 characters. Older, shorter passwords still sign in.
- Health: `GET /api/health` (web) answers with the commit each Worker runs, `{"version": "<web>", "brain": "<Brain>"}`. After a rollback of one of them the two differ. Brain's own `/health` is private.
- Brain/Ingestion: `workers_dev: false`
- **Corpus D1:** the config label `useful-brain-corpus-staging`.
  - **Since 2026-12-19** that label points at the D1 database named `useful-brain-corpus-staging-fra`: an exact copy, served from Frankfurt beside the operations database. The first copy sat in Bucharest, about 40 ms a round trip from Frankfurt against 10. It was deleted on 2026-12-19, after the switch.
  - **Use the config.** Always name it with `--env staging -c workers/brain/wrangler.jsonc`, which resolves through `database_id`. Without the config, the label names no database.
  - **No rollback past the move.** Rolling a Worker back to a version from before 2026-12-19, or reverting #220, binds the deleted database: fix forward.
- **Placing a database.** `--jurisdiction eu` doesn't choose the data center (staging's first two databases, created 3 seconds apart, landed in Bucharest and Frankfurt).
  - Create it with `--jurisdiction eu` from a Frankfurt-served machine; the Frankfurt copy was made that way.
  - Then check where it's served with `wrangler d1 execute <real name> --remote --json --command "SELECT 1"` (`meta.served_by_colo`).
  - Recreate it until both of an environment's databases share a data center.
- Operations D1: `useful-brain-operations-staging`
- Vectorize: `useful-brain-staging-bge-m3` 1024 cosine (embedder `@cf/baai/bge-m3`)
- R2: `useful-brain-sources-staging` (`eu`)
- Approval workflow: `useful-brain-approval-staging`

## Seeding the Brightwell corpus

Seed Brightwell, don't upload it. Everywhere but on a company's own install (`RUNTIME_ENV=production`, decision 0029), the promote guard also scores the Brightwell questions against the seeded `bw_*` document ids and their manifest access rules, while an upload gets an `upl-*` id and the dialog's readers. The rows are built keyword-only with no model; then an admin's Reindex builds the vectors and Promote runs the guard.

- **Staging:** from the Actions tab, run **Ops** on `main` with job `demo-data` and target `staging` (no reviewer). It replaces the whole staging corpus in one transaction, checks it matches the build and seeds the 148 people with a thrown-away password, as on the demo (`runbooks/demo.md`). Old chats may cite chunks it replaced. Then, as an admin in Sources, **Reindex** (one bge-m3 embedding per chunk, about 990, well under a cent) and **Promote**.
- **Local:** with the stack stopped, build into a fresh dir and load the rows into the local corpus, then start the stack and Reindex and Promote in Sources:

  ```sh
  dir=$(mktemp -d)
  npx wrangler d1 migrations apply useful-brain-corpus-demo --local --env demo -c workers/brain/wrangler.jsonc --persist-to "$dir"
  npm run build:demo-corpus -- "$dir" "$dir/corpus.sql" --replace
  npm run db:local
  npx wrangler d1 execute useful-brain-corpus-development --local -c workers/brain/wrangler.jsonc --persist-to .wrangler/state --file "$dir/corpus.sql"
  ```

## Daily checks

1. `GET /api/health` returns 200.
2. Confirm no real company objects in R2.
3. Record gross Cloudflare spend before credits. Idle should stay at the existing Workers Paid minimum.

## Health alerts

`.github/workflows/health.yml` looks at each environment every 30 minutes and fails when something's wrong, so GitHub emails you. It asks `/api/health` (does the app answer?), then `/api/health/deep`: two read-only queries in Brain, which answer with the codes below and never a count, name, id or size. Without the token that address is a 404 and reads no database. Off until you turn it on:

1. Make a token: `openssl rand -hex 32 | gh secret set HEALTH_CHECK_TOKEN`
2. Save the address: `gh secret set HEALTH_URL_STAGING` (and `HEALTH_URL_PRODUCTION`), such as `https://brain.example.com`.
3. Deploy, so Brain gets the token. Staging: merge something, or re-run the latest Deploy run that a push to `main` started (a manual run doesn't deploy staging). Production: deploy it as you always do.
4. Name the environments to check: `gh variable set HEALTH_CHECKS --body staging` (or `"staging production"`).
5. Try it: `gh workflow run health.yml`. A manual run fails on any problem, so green means healthy.
6. Have the emails come to you: `gh workflow disable health.yml`, then `gh workflow enable health.yml`. GitHub sends them to whoever last turned the workflow on or changed its schedule, and only if Actions emails are on in your notification settings.
7. Prove an email arrives. Do steps 1, 2, 4 and 6 before you deploy: Brain has no token yet, so the next scheduled run fails with `CHECK_REFUSED` and should email you within the hour. Then do steps 3 and 5. Already deployed? Set a new token (step 1), wait for the email, then deploy.

To change the token, repeat steps 1 and 3. To stop, delete the variable `HEALTH_CHECKS`.

**These are repository secrets and variables, not a GitHub Environment's.** A job that names an Environment with a required reviewer waits for that person every time, and each run would count as a deploy there. So staging and production share one token. All it opens is this check. A `HEALTH_CHECK_TOKEN` on an Environment would win over it at deploy and break the check, so don't set one.

**A lasting problem emails once a day, not every 30 minutes.** A scheduled run fails for a problem the scheduled run before it didn't find, and again each new day (UTC) it lasts. One that clears and comes back emails again each time. The runs between are green with a warning, so only a manual run's green is proof of health.

**In a public repository anyone can read the codes**, and so see when your app is down. A company may prefer a private copy.

**What it can't tell you.** A public repository's schedule stops after 60 days without activity in the repository, and nothing emails you about that: turn it on again as in step 6. Runs can start late when GitHub is busy. In a private repository each run costs a minute, about 1,440 a month: roughly $9 of the $12 of Actions usage in GitHub's free plan (December 2026). Public repositories don't pay.

| Code | What it means | What to do |
|---|---|---|
| `APP_DOWN` | `/api/health` didn't answer 200 three times in a minute | Open the app. Down after a deploy: roll back (`rollback.md`). Otherwise check Cloudflare's status page and the Worker's errors in the dashboard |
| `CHECK_REFUSED` | Brain has no token, or another one | Repeat step 3, then steps 1 and 3 |
| `CHECK_FAILED` | The app answers, but its deep check gave no usable answer | Run the workflow again. If it stays, look at Brain's errors in the Cloudflare dashboard |
| `NOT_SET_UP` | The address or the token isn't set on the repository, or `HEALTH_CHECKS` names something other than `staging` and `production` | Steps 1, 2 and 4 |
| `CORPUS_DB_DOWN`, `OPERATIONS_DB_DOWN` | The documents database, or the one with accounts and chats, failed the check's query | Check Cloudflare's status page and the database in the dashboard. Right after a deploy: did its migrations run? |
| `CORPUS_DB_NEARLY_FULL`, `OPERATIONS_DB_NEARLY_FULL` | The database is at 8 GB. D1 stops at 10 GB, and Cloudflare can't raise that | Plan now: find what grows with `wrangler d1 info` and the row counts. For the documents database, about 12 copies of the library are normal (live, 10 to roll back to and a draft). More means the job that deletes old ones fails: `SELECT id, emptying_since FROM corpus_generations WHERE emptying_since IS NOT NULL AND emptied_at IS NULL` stays the same for hours, and Brain logs `old-generation-empty`. On Workers Free the limit is 500 MB, which this doesn't watch |
| `NO_LIVE_DOCUMENTS` | Documents were published before, but none are live, so every question is refused | Admin, Sources: roll back to the version before, or publish the draft |
| `UPLOAD_STUCK` | A file in the open draft hasn't moved for 3 hours | Admin, Sources: discard the draft and upload again |
| `DRAFT_STUCK` | The draft hasn't moved for 3 hours, or stayed paused past the day its checks could run again. A draft that waits for you (ready, or failed its checks) isn't stuck | Admin, Sources: discard the draft and start again. If it comes back, look at the ingestion workflow's errors in the dashboard |
| `DRAFT_WAITING` | The open draft needs a person: its checks failed over 3 hours ago, after running again by themselves, or it's been ready for 2 days. What a Drive sync found counts from the day it was first found, also when its draft gave way and was made again: 2 days, or 1 day when it removes documents or changes who can read them. No GitHub or Drive sync runs while a draft is open | Admin, Sources says why. Promote it, or run the checks again and then promote it. Discarding ends the alert only for a draft no Drive sync made: a Drive folder finds the same changes again and makes a new one. For those, publish the draft, undo the change in Drive, or pause or disconnect the folder. If a draft is still open, ready or with failed checks, discard it too: undoing the change or pausing the folder alone doesn't end the alert while it's there. No draft there? The folder makes it again at its next check |
| `SYNC_STUCK` | A GitHub or Drive sync is still open an hour past its 2-hour deadline, so the upkeep that should end it isn't working | Check in the dashboard that Brain's scheduled runs (every 5 minutes) pass |
| `SYNC_FAILING` | A connected Drive folder or GitHub repository hasn't synced well for a day: every sync since failed, or a folder's hourly check doesn't run. Usually the folder is no longer shared, or a key or permission changed. A failed check in Drive that's followed by a good one raises nothing. GitHub syncs only when someone asks, so there one failed sync is enough | Admin, Settings, Connectors says why, with what to do. For GitHub, press Sync now: nothing tries again by itself. For Drive, fix what it says, and the next hourly check picks it up. It clears with the next sync that works, or when you pause or disconnect it |
| `APPROVAL_STUCK` | Someone approved an action, and 3 hours after the approval ran out it neither ran nor ended | The same check as for `SYNC_STUCK`, and Brain's queue |
| `ERASE_STUCK` | Someone was erased over 3 hours ago, and some of their chats or requests are still there | Brain's scheduled runs (every 5 minutes) finish it by themselves, and there's nothing to press in the app. Check in the dashboard that they pass, and look for `erase_finish_failed` in their logs: it says what stopped it. It clears once a run gets through |
| `OLD_CHATS_STUCK` | Chats that should be gone by the rule in Settings are still there a day later | Look for `chat_retention_failed` in the logs of Brain's scheduled runs |
| `QUESTIONS_FAILING` | The last 3 questions within 3 hours ended without an answer because a search, a model or the app failed. A refusal for lack of evidence doesn't count, nor does pressing Stop | Ask a question. If it fails, Admin, Activity shows why. Then as for the model codes below |
| `WORKERS_AI_FAILING`, `AI_GATEWAY_FAILING` | The last 3 calls to the models, or to Gemini through AI Gateway, failed, all within 3 hours | Ask a question. If it fails, check Cloudflare's status page, then the account's limits and credits. It clears with the next call that works |
| `VECTORIZE_FAILING` | The last 3 questions within 3 hours searched by keyword only: the search index or the embedding model failed | As above. Answers still come, but they find less |

The question, model and search codes read what people's own questions recorded, so they say nothing while nobody asks.

## Vectorize inventory secrets (Ingestion worker)

Draft reconciliation lists the whole Vectorize index through the REST API when these two secrets are set, so it can find orphan vectors. Without them it stays binding-only (`getByIds` on the ledger) and records `inventory_checked = 0`. Create an API token with the Account > Vectorize > Read permission only. Values live in the password manager and the GitHub Environment, never in the repo.

Staging and the preview: add the token as the `VECTORIZE_API_TOKEN` secret in the target's GitHub Environment, next to its `CLOUDFLARE_ACCOUNT_ID`. The next CI deploy uploads both to Ingestion together, or neither (`docs/ci.md`).

What the config already gives staging: `VECTORIZE_INDEX_NAME` is `useful-brain-staging-bge-m3`, the same index Ingestion's staging block binds, and corpus migration `0006_draft_inventory.sql` is in `migrations/corpus/`, which CI applies before every deploy. So the check is on for staging from the first CI deploy that runs with `VECTORIZE_API_TOKEN` in the `staging` Environment. Until then it records `inventory_checked = 0`. Confirm it once with the verify step below.

Local dev: put `VECTORIZE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in `workers/ingestion/.dev.vars` (gitignored). The index name is the plain var `VECTORIZE_INDEX_NAME` in `workers/ingestion/wrangler.jsonc`, kept equal to each environment's Vectorize `index_name` by a test. Run `npm run db:local` so the local corpus database has migration 0006.

Behavior to know:

- The two secrets switch the feature on. With neither set, reconciliation is binding-only, whatever `VECTORIZE_INDEX_NAME` says (it is a plain var in every environment). With both set it lists the index. With only one secret, or both and no index name, reconciliation fails closed (not reconciled, reason "inventory partly configured") and the worker logs the missing setting names.
- An orphan in the draft's own namespace (a vector in the index with no D1 row) fails the draft after the retries run out. Orphans in other namespaces are counted only.
- More than 2,000 unknown vectors (ids in the index with no D1 row) is retried while the check is pending, since purge deletes may still be landing. If it persists, the final attempt fails closed with a reason naming the count, because the rest could hide an in-draft orphan. The draft then ends as `RECONCILIATION_FAILED` and has no re-check route. Clean up the index, then start a new upload or draft.
- A 429 from the API is waited out only when `Retry-After` is a whole number of seconds, 60 or less, with at most 5 retries per page and 60 seconds of waiting in total. A date form, a larger number or no header fails the attempt and the step retries.
- One listing has a 240 second deadline, waits and in-flight requests included, with a 100 millisecond gap between pages of up to 1,000 ids. At roughly half a second per request the listing alone fits an index of about 100,000 vectors (the planned envelope, about 100 pages, around one minute). The whole reconcile step shares one 5 minute timeout: the ledger `getByIds` fetches, the listing and the orphan resolution all run inside it. A full-envelope reindex draft may therefore only finish on the final attempt, and short pages or a slow API make that more likely. On the deadline the attempt fails and the step retries; on the final attempt the draft fails closed.
- Orphan counts are written to `draft_checks` (`inventory_checked`, `orphan_vectors`, `orphan_vectors_in_draft`) and are not shown in the admin UI. Read them with `wrangler d1 execute` against the corpus database. `inventory_checked = 0` means the check ran binding-only.

Verify after setting the secrets: upload one file on staging, let the draft finish, and confirm its `draft_checks` row has `inventory_checked = 1`. The live API's all-namespace listing and `totalCount` semantics are unverified until this runs once. If it fails closed with a "list is incomplete" or "more ids than totalCount" error, the count semantics differ from the docs and the check needs adjusting.

## Google Drive service account (Ingestion)

Drive sync ([decision 0017](../decisions/0017-google-drive-sync.md)) signs in as a Google service account. Use one per environment (`<env>` is `staging` or `production`). Without its key everything else works and Settings says Google Drive isn't set up.

1. In the Google Cloud project, turn on the Drive API and create the account. Give it no project role and no domain-wide delegation: it only ever sees folders shared with its address.

   ```bash
   gcloud services enable drive.googleapis.com
   gcloud iam service-accounts create drive-sync-<env> --display-name "Drive sync (<env>)"
   ```

2. Create a key and send it straight into the GitHub Environment. It never touches disk, the repo or a chat.

   ```bash
   gcloud iam service-accounts keys create /dev/stdout --iam-account <the account's address> \
     | jq -c '{client_email, private_key_id, private_key}' \
     | gh secret set GOOGLE_DRIVE_SERVICE_ACCOUNT_KEY --env <env>
   ```

3. The next CI deploy uploads it to Ingestion (on `production`, one you start). Settings, Connectors, Google Drive then shows the address to share folders with.

Behavior to know:

- **Rotation:** repeat step 2, let a deploy run, sync a folder, then delete the old key (`gcloud iam service-accounts keys list`, then `keys delete`). The address stays the same, so no folder is shared again.
- **A leaked key:** delete it in Google first. Its holder could read every folder shared with the account until then. Syncs fail with "Google Drive isn't set up" and remove nothing.
- A sync that failed shows why in Settings. The codes are in `drive_syncs.error_code` in the corpus database.
- To stop every folder at once, delete the key in Google.

## Claude and ChatGPT access (Brain)

Decision 0023. Staging has its token store (steps 1 to 3, done 2026-12-29), so an admin can turn access on in Settings. Without a store, `/mcp` and the sign-in paths answer 404, Settings has no Claude and ChatGPT row, and Brain refuses to turn it on. The steps below are how staging was set up, each a Lane 4 step for Wasim. A company's own install follows [install.md](../install.md#14-optional-github-google-drive-claude-and-chatgpt) instead. `src/lib/cf/wrangler-config.test.ts` refuses a committed store or `PUBLIC_ORIGIN` anywhere but staging.

1. Create the store: `npx wrangler kv namespace create useful-brain-connected-apps-staging`. It prints an id. Don't let Wrangler add it to a config.
2. Give the `staging` Environment's Cloudflare token the account permission **Workers KV Storage: Read**, which the preflight needs to find the store. The plan the token was made from (`docs/plans/2026-12-10-e2e-and-ship.md` §2) has no KV permission, so CI can't create or see a namespace.
3. A config PR adds one line to the `staging` block of `workers/brain/wrangler.jsonc`: `"kv_namespaces": [{ "binding": "OAUTH_KV", "id": "<the id>" }],`. The preflight fails before any migration when that id doesn't exist or is left out.
4. After that deploy, an admin opens Settings, Workspace and turns on Claude and ChatGPT. Connect Claude or ChatGPT with the link under Settings, Account, and check that a document you can't read isn't found.

`PUBLIC_ORIGIN` in the same block must be the web app's own host: tokens are bound to `<PUBLIC_ORIGIN>/mcp`, so changing it ends every connection (a test compares it with the web route). Never bind the store in the demo.

- **Stop everything now:** turn it off in Settings, Workspace. It works from the next request, and turning it on again doesn't bring old connections back.
- **Who looked at what:** `connected_app_events` in operations D1 holds each connect, refresh, search, fetch (with the document id) and disconnect. Never search words, text or tokens.
- **Emptying or replacing the store** signs every app out. Nothing else is in it.

## Connector token key pair (Ingestion and Brain)

The GitHub connector token is stored envelope-encrypted in corpus D1 ([decision 0006](../decisions/0006-github-connector-token-storage.md)). Brain encrypts with the public key; only Ingestion holds the private key and can decrypt. Use one key pair per environment.

1. CI applies corpus migration `0007_connectors.sql` (additive) before the deploy, so there's nothing to run.
2. Generate an RSA-OAEP key pair (SHA-256, 3072 bits or more) and send the private JWK straight into the GitHub Environment (`staging` or `production`). It never touches disk, the repo or a chat. Only the public members (`kty`, `n`, `e`) go to `connector-public-key.json`:

   ```bash
   node --input-type=module -e '
   import { writeFileSync } from "node:fs";
   const { publicKey, privateKey } = await crypto.subtle.generateKey(
     { name: "RSA-OAEP", modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
     true, ["wrapKey", "unwrapKey"]);
   const pub = await crypto.subtle.exportKey("jwk", publicKey);
   writeFileSync("connector-public-key.json", JSON.stringify({ kty: pub.kty, n: pub.n, e: pub.e }));
   process.stdout.write(JSON.stringify(await crypto.subtle.exportKey("jwk", privateKey)));
   ' | gh secret set CONNECTOR_TOKEN_PRIVATE_KEY --env <env>
   ```

3. Give Brain the public half, then delete the file.
   - **Production:** `gh variable set CONNECTOR_TOKEN_PUBLIC_KEY --env production < connector-public-key.json`. The deploy checks that the two halves match.
   - **Staging:** put the file's contents (a JSON string, quotes escaped) into `CONNECTOR_TOKEN_PUBLIC_KEY` in the `staging` block of `workers/brain/wrangler.jsonc`, through a PR. It's public, so it's committed. `src/lib/cf/wrangler-config.test.ts` refuses anything but `kty`, `n` and `e`, a non-RSA key or a modulus under 3072 bits.
4. The next deploy gives Ingestion and Brain their halves together: the PR's merge on staging, a **Deploy** run on production.

Behavior to know:

- Staging's and the preview's Ingestion blocks list `CONNECTOR_TOKEN_PRIVATE_KEY` under `secrets.required`, so an Ingestion deploy there fails when neither the Worker nor the GitHub Environment has it. Staging's Worker has held its key since before CI carried it, so its Environment needs none until the next rotation. In production it's optional: without the pair, GitHub sync stays off.
- Once `secrets` is declared, local dev loads only the listed keys from `workers/ingestion/.dev.vars`. The local blocks (top level and `development`) therefore also list `VECTORIZE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`; a missing one only warns. Deployed blocks don't list them, since they're optional there. For local connector work, generate a separate local pair and put the private JWK in `.dev.vars` as `CONNECTOR_TOKEN_PRIVATE_KEY`.
- While `CONNECTOR_TOKEN_PUBLIC_KEY` is empty, Brain can't store a token: connecting fails with `KEY_UNAVAILABLE`.
- The key id is the RFC 7638 thumbprint of the key, computed by both Workers, so there's no key id to set.
- **Rotation:** generate a new pair and repeat steps 2 to 4. Tokens sealed under the old key fail closed (`KEY_UNAVAILABLE`), and Settings asks for the token again.
- **Disconnect** NULLs the stored token, but D1 Time Travel can restore the old row for 30 days (7 on Free) and the private key still exists. A token is only dead once it's deleted on GitHub.

## Dictation's speech model (R2)

Decision 0025. The browser downloads the model from `/api/dictation/model/<file>`. The files are in the documents bucket under `dictation-model/<version>/`, with the model's `LICENSE` and `NOTICE.md`. No other code reads that folder.

- **Copying is part of every deploy** except the demo's (`scripts/dictation-model.mjs`, before the migrations). Each file's SHA-256 is checked before it's stored. When all are there, it writes `manifest.json` beside them, with each file's length and hash. A file is skipped when R2 lists it with the right length and the manifest doesn't say otherwise, so a run usually takes a listing and one small read. The first deploy, or a new version, downloads 284 MB from Hugging Face.
- **The step failed:** nothing was deployed and the live version is untouched. A network error, a 429 or a 5xx is tried 3 times first. "the publisher" means Hugging Face, "R2" means Cloudflare: re-run the job, and it carries on with the files still missing. "R2 answered 403" means the Environment's Cloudflare token lost **Workers R2 Storage: Edit**. A hash that doesn't match means the file isn't the one we pinned: don't change the hash, find out why.
- **"Dictation isn't ready here yet"** with `DICTATION_MODEL_MISSING` in Brain's log: a file is gone from R2 or has another length. Re-run the latest `main` deploy, which puts it back.
- **A new model or a changed file:** change `src/lib/dictation/model.ts` with a new `DICTATION_MODEL_VERSION`, and `papers.ts` if the licence or notice changed. The next deploy copies it beside the old one.
- **Removing a version** (an old one, or all of it once no live app offers dictation; the next deploy copies the current one again). Look first at which version `model.ts` on `main` names. Deleting it can't be undone, but a deploy can copy it again:

  ```bash
  version=<the version to remove>
  for file in encoder.onnx encoder.bin bridge.onnx bridge.bin decoder.onnx decoder.bin frontend.f32 tokenizer.json LICENSE NOTICE.md manifest.json; do
    npx wrangler r2 object delete "useful-brain-sources-staging/dictation-model/$version/$file" --remote --jurisdiction eu
  done
  ```

  Browsers that already have the model keep their own copy.

## Turning on Gemini (answer model through AI Gateway)

Brain's `CHAT_BACKEND` var picks the answer model: `workers-ai` (DeepSeek V4.1 Flash, the setting in every environment today) or `vertex-gateway` (Gemini 3.8 Flash on Vertex AI, billed to the Vertex project, [decision 0008](../decisions/0008-gemini-on-vertex-through-ai-gateway.md)). Embeddings and the reranker stay on Workers AI. The demo stays model-free and refuses any gateway setting. Do this per environment, preview or staging first.

Staging ran Gemini from #184 until 2026-12-13, when Wasim moved it back to DeepSeek after the Brightwell eval: 113/120 for Gemini against 115/120 for DeepSeek, with a median answer of 19 s against 4 s ([write-up](../../evals/model-evals/2026-12-13-brightwell-gemini-vs-deepseek.md), #210). He also had the Gemini setup taken down: the staging Environment's three gateway secrets and Brain's copies of all four, the Run token, the gateway's Vertex provider key and the Vertex service account. Turning it on again starts at step 1. The `useful-brain` gateway is kept, with no key or token, for its request logs.

Wasim's steps (no values go in the repo or a chat):

1. **Google Cloud.** Pick or create the project that holds the Vertex credits. Enable the Vertex AI API (`aiplatform.googleapis.com`). Create a service account with only the Vertex AI User role (`roles/aiplatform.user`) and create a JSON key for it. Keep the key in the password manager.
2. **AI Gateway.** In the Cloudflare dashboard, AI > AI Gateway, create a gateway for the environment (new gateways require authentication). In its Settings, turn on **Authenticated Gateway** if it's off and **Require provider credentials**, so nothing falls back to Cloudflare-billed credits. Leave log payload collection off.
3. **Provider key.** In the gateway's Provider Keys, Add API Key: provider Google Vertex AI, paste the service account JSON, alias `default`, and pick the region `global` (Gemini 3.8 Flash serves only `global`, `us` and `eu`).
4. **Gateway token.** Create an authentication token with AI Gateway Run permission (it works for every gateway in the account, so keep it to Brain).
5. **GitHub Environment.** In the target's Environment, add the secrets `AI_GATEWAY_TOKEN` (the Run token), `AI_GATEWAY_ID` (the gateway's name) and `VERTEX_PROJECT_ID`, next to the existing `CLOUDFLARE_ACCOUNT_ID`. The next CI deploy uploads all four to Brain together; a token without the other three fails the deploy step. Brain keeps answering on Workers AI until step 7.
6. **Smoke test** on that environment with `CHAT_BACKEND=vertex-gateway`: ask one question that makes the agent search (one tool call, then the answer). Pass when the answer is cited, its `messages` row has `answer_model = 'google/gemini-3.8-flash'` and `input_tokens` and `output_tokens` set (check `cached_tokens` and `reasoning_tokens` too: NULL means Vertex didn't report them), and the gateway's log shows the request as Google Vertex AI with the stored key and no Unified Billing charge. If the gateway refuses the OpenAI-compatible `endpoints/openapi` path, switch the runner to Vertex's native `:generateContent` (decision 0008, fallback). A second request in the same turn failing with HTTP 400 INVALID_ARGUMENT points at a lost thought signature.
7. **Flip.** A config PR sets `CHAT_BACKEND` to `vertex-gateway` in that environment's block of `workers/brain/wrangler.jsonc` (and `VERTEX_LOCATION` if not `global`), with the smoke test noted. Sources' Overview then shows an AI Gateway (Gemini) row fed by the gateway calls. It's a model change, so it also carries a Northwind eval run on Gemini under a cap Wasim approves (`REVIEW.md`, `VERIFY.md` §4): `npm run eval:northwind` pins DeepSeek's model id today, so that PR teaches it the selected backend's model first. The eval also shows whether the agent's token budgets (`src/lib/agent/budgets.ts`) need raising: Gemini reports real usage and Workers AI reported 0.

Behavior to know:

- With `CHAT_BACKEND=vertex-gateway` and any of the four secrets missing or malformed, or `VERTEX_LOCATION` not `global`, `us` or `eu`, every Brain request fails with `INTERNAL_ERROR` (health included) and the log names the missing settings. It never falls back to DeepSeek. Switching back is setting `CHAT_BACKEND` to `workers-ai`.
- Every gateway request sends `cf-aig-authorization`, `cf-aig-no-wholesale: true` and `cf-aig-collect-log-payload: false`, and never an `Authorization` header.
- Token usage per answer is in `messages` (`input_tokens` includes `cached_tokens`; `output_tokens` includes `reasoning_tokens`), summed on Overview. Failed turns record none.

## Moving an environment to a new embedding model or index

Vectors from different embedding models are never mixed. A generation records its embedding model, and draft building re-embeds every chunk unless the base generation used the current model. The retrieval configuration version includes the embedder, so runs before and after the change are distinguishable. Generations from before the switch keep the Qwen label (the migration default). Brain skips the vector channel for a generation whose label differs from the current model (recorded as a degraded vector channel), and promote and rollback refuse such a generation. Staging moved from Qwen3 to BGE-M3 on 2026-10-25.

Preconditions: discard any open draft first (reopening a draft from before the switch fails), and change Brain and Ingestion in one PR so the CI deploy gives both the same index.

1. Create the index with the `acl_group` metadata index (name per `workers/brain/wrangler.jsonc`):

   ```bash
   npx wrangler vectorize create <name> --dimensions=1024 --metric=cosine
   npx wrangler vectorize create-metadata-index <name> --propertyName=acl_group --type=string
   ```

2. Merge a PR that sets the new `index_name` and the matching `VECTORIZE_INDEX_NAME`; CI deploys Brain and Ingestion from it.
3. Reindex, then promote, as the operator: Brain `/knowledge/reindex` and `/knowledge/promote`. Between the deploy and the promote, retrieval is keyword-only: the old active generation is Qwen-labelled, so the vector channel is skipped and traces show it as degraded.
4. Delete the old index only after a promoted generation passes the retrieval and ACL checks.

Development already points at `useful-brain-development-bge-m3`, created on 2026-10-25 with the `acl_group` metadata index and Northwind loaded. On a fresh account, create it the same way:

```bash
npx wrangler vectorize create useful-brain-development-bge-m3 --dimensions=1024 --metric=cosine
npx wrangler vectorize create-metadata-index useful-brain-development-bge-m3 --propertyName=acl_group --type=string
```

## Incidents (fail closed)

- Missing identity, ACL, corpus state, citations, or tool permission: refuse.
- Partial D1/Vectorize write: record and reconcile; do not hide.
- Revoked connector: deny.
- Invalid citation: refuse grounded answer.

## Revoking an action connector

The connectors durable tools write through (`support-desk`, `action-sink`, `mcp-tickets`) have a live state row in operations D1 (migrations `0016_connector_states.sql` and `0021_rename_mcp_connector.sql`, which CI applies before each deploy; the `mcp-northwind` row 0016 made is no longer read). An admin revokes or restores one with Brain `POST /admin/connectors/state` and `{ "connectorId": "<id>", "status": "revoked" }` (or `"active"`). For Support desk, Settings, Connectors does the same: Revoke (after a confirm) and Restore. `GET /config` reads the live state, so Settings shows Support desk as Revoked while it is; a missing row reads as revoked, like every guard. The route only updates an existing row, so a deleted row can't be restored from Settings (Restore fails): apply `0016_connector_states.sql`'s seed for it again. While a connector is revoked, approving one of its actions, or resuming one already approved, rejects the approval, denies the tool call and fails the run. The agent still proposes tickets while Support desk is revoked. Restoring it only affects later approvals.

## Release modes (synthetic)

- `shadow`: Convex remains the live UI. Cloudflare scores in the background.
- `canary`: Convex remains live. 10% synthetic traffic may exercise Cloudflare.
- `staging_primary`: Cloudflare staging is the synthetic source of truth. Still no real company data.

Phase 7B production-primary is closed.
