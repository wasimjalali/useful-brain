# Public demo runbook (brain.usefulbuild.com)

The public demo is the real Useful Brain app on synthetic Brightwell data, with no model. Its images, scans and sheets are seeded as the text an upload would index (images and scans from their ground truth, since the demo has no vision model).

- **No AI.** The demo Brain binds no Workers AI and no Vectorize. `DEMO_MODE=true` refuses to start if `AI` is ever bound (`src/lib/demo/demo-mode.ts`), and the config test checks the bindings.
- **Scripted answers.** Six starter questions (`src/lib/demo/demo-script.ts`) run the real keyword search, then answer with sentences copied verbatim from the right Brightwell document, cited with the labels search returned. Any other question gets the app's own not-enough-evidence answer. The scripted runtime is `src/lib/demo/demo-runtime.ts`. It adds no delay of its own.
- **No sign-in.** A page visit without a session gets a new demo admin (`src/lib/demo/demo-sign-in.ts` in the web proxy, Brain `POST /auth/demo`). Each visitor has their own chats. Visitors are left out of People.
- **Read-only.** Brain refuses every write except a visitor's own chat writes (`demoRequestAllowed`): uploads, invites, passwords and reset links, corpus changes, evaluations and approvals return `403` with "Changes are turned off in this demo."
- **Hourly cleanup.** A cron (`17 * * * *`) removes visitors older than a day with everything they made, in bounded batches (`src/lib/demo/demo-cleanup.ts`).
- **Abuse limits.** The web Worker rate-limits new demo sign-ins to 10 a minute per address (`DEMO_SIGN_IN_LIMIT`), only real browser page loads (`Sec-Fetch-Mode: navigate`) sign in, and Brain caps new visitors at 300 an hour.

## Resources

| What | Name |
|---|---|
| Web Worker | `useful-brain-demo`, custom domain `brain.usefulbuild.com` |
| Brain Worker | `useful-brain-brain-demo` (Service Binding only) |
| Corpus D1 | `useful-brain-corpus-demo` |
| Operations D1 | `useful-brain-operations-demo` |

Both databases are in Europe (Western and Eastern), so the Brain Worker is placed beside them (`placement.region`): a far-away visitor crosses the ocean once a request, not once a query. The region is explicit because Smart Placement needs steady traffic the demo doesn't have. Web runs near the visitor.

There is no R2 bucket, queue, workflow, Vectorize index or Ingestion Worker for the demo.

## Build the data

CI loads the demo data, never a laptop. Every demo deploy builds the corpus and people from its commit and loads each only when the demo's differ (`scripts/demo-corpus-fingerprint.sql`, `scripts/demo-people-fingerprint.sql`): a rebuilt corpus gives every passage a new id, and a load takes the database offline while it runs. To force a rebuild, run **Ops** from the Actions tab on `main` with job `demo-data` and target `demo`. Nothing runs until the repository variable `DEPLOY_ENABLED` is `true`. It works on a fresh database and on one that already holds a corpus. The job (`.github/workflows/ops.yml`, steps 2 to 5 in `.github/actions/demo-data`, shared with the deploy):

1. Checks both databases exist and neither records a migration the commit lacks (`scripts/deploy-preflight.mjs demo`), then applies the migrations to both.
2. Seeds the corpus locally with the app's own code and no model (`npm run build:demo-corpus -- <dir> <dir>/demo-corpus.sql --replace`). The SQL deletes every corpus row, children first, then inserts the new rows; the remote's FTS triggers rebuild both search indexes as rows land.
3. Loads the file into `useful-brain-corpus-demo`. D1 runs it as one transaction, so a failure leaves the old corpus in place.
4. Fails unless the remote's chunk, FTS, catalog and active-generation numbers equal the local build's (the build prints its chunk count), with the FTS indexes in step.
5. Seeds the 148 synthetic people with a random password that's masked and thrown away (nobody signs in with it), then checks all 148 are there. The seed upserts, so a rerun is safe, and a rerun on a demo that still holds the Northwind people moves them to their `@brightwell.example` emails.

Chats visitors already have may cite chunks the rebuild replaced; the hourly cleanup removes those visitors within a day.

## Deploy

CI deploys the demo, never a laptop (decision 0005), on every merge to `main`, right after staging passes (decision 0020). To retry one, run **Deploy** on `main` from the Actions tab with target `demo`. Don't re-run an old failed job once a later merge has deployed: it would put the older commit back. The job checks both databases exist, applies their migrations, loads the data if it changed, deploys Brain and then web, and checks `/api/health` (`docs/ci.md`). Nothing runs until the repository variable `DEPLOY_ENABLED` is `true`.

## Smoke

Open `https://brain.usefulbuild.com` in a fresh private window. You should land on Chat as Demo Admin with six starter questions. Each one answers with citations and the evidence panel. An off-script question says there isn't enough evidence. Admin pages load, and Sources upload or an invite says changes are turned off.
