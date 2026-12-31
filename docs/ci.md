# How CI runs

CI holds only the must-haves. Two workflows run on pull requests into `main` (and still `fleet/**`, which no new work uses, decision 0021); on a push to `main`, `deploy.yml` calls `ci.yml`, so CI runs once per merge whether deploys are on or not. A PR stacked on another feature branch gets CI once it's retargeted. A new push cancels the PR's older run (runs are grouped by PR number); runs on `main` always finish.

## `ci.yml`

| Job | Runs |
|---|---|
| `check` | `npx tsc --noEmit`, `npm run typecheck:workers`, `npm run lint`, `npm test` (Vitest in jsdom, then the Brain and Ingestion workerd suites). Then the docs steps: byte budgets on `AGENTS.md`, `REVIEW.md` and `VERIFY.md`; `node scripts/check-feature-map.mjs FEATURE_MAP.md` (every E2E spec named); `node --test scripts/check-feature-map-test.mjs`; `node --test scripts/deploy-preflight-test.mjs` (the preflight, and the deploy gate for our repo and a copy) |
| `build` | `npm run build` (it ends with `scripts/check-first-load.mjs`, which fails when a chat page's first-load scripts or fonts pass their budget, and `scripts/check-asset-size.mjs`, which fails on a static file over the 25 MiB Cloudflare takes), `wrangler deploy --dry-run` for Brain and Ingestion in `development`, `staging`, `preview` and `production` (filled with made-up values, as a deploy fills it), then the dependency audit: it reads `npm audit --omit=dev --json` and fails on any high or critical advisory. Only a missing report (the registry's audit endpoint down) degrades to a warning, after 3 tries |
| `e2e` | the UI suite (`npm run test:e2e`, `playwright.config.ts`) in the Playwright image that matches the pinned `@playwright/test`: it builds the app, boots the model-free demo stack on 127.0.0.1 (`scripts/e2e-stack.sh`), then runs every spec in `e2e/`: each screen in light and dark at 1440px against the committed Linux baselines with an axe check on each, and the member and admin flows. Uploads `e2e-report` (the HTML report) and `e2e-screenshots` (every screen's image, plus expected, actual and diff for a failure) |
| `ci` | the roll-up: green only when `check`, `build` and `e2e` all passed. A failed, skipped or cancelled job makes it red |

`npm run lint` includes the ui-base token check (`lint:tokens`).

## The e2e baselines

The baselines live in `e2e/visual.spec.ts-snapshots/` and are made only on Linux, in CI, never on a Mac (`pr-gates` refuses macOS and Windows images). A PR that changes the look on purpose regenerates them:

1. `gh workflow run ci.yml --ref <branch> -f update-baselines=true`. The `e2e` job rewrites every baseline, uploads them as the `e2e-baselines` artifact, then runs the normal check against them on a fresh stack. Nothing is committed from CI.
2. `gh run download <run-id> -n e2e-baselines -D e2e/`, check the images, and commit them, so the diff shows in the PR.
3. The PR's own `e2e` run must pass against them.

The `e2e-baselines` artifact also holds `open-pictures-snapshots/`, the `/open` pictures (`e2e/zz-open-pictures.spec.ts`), and a failed capture turns that run red while the screen baselines are still good.

Dynamic text (dates, weekdays, relative times, durations, clock times and ids) is masked with a fixed placeholder before each shot (`e2e/support.ts`). The axe check holds each screen to its entry in `KNOWN_AXE` (`e2e/visual.spec.ts`): a new issue fails, and so does a fixed one until its entry is lowered, so the list only shrinks.

## `deploy.yml`

Every deploy runs here (decision 0005), never from a laptop. Plan: `docs/plans/2026-12-10-e2e-and-ship.md` §2.

| Trigger | Target | GitHub Environment |
|---|---|---|
| Push to `fleet/**` | `preview` | `preview` (deployment branches `fleet/*`) |
| Push to `main`, only in `wasimjalali/useful-brain` | `staging`, then `demo` | `staging` and `demo` (deployment branches `main`) |
| Manual run from `main`, target `demo` | `demo` | `demo`: the same demo deploy by hand, to retry it |
| Manual run from `main` or a `v*` tag, target `production` | `production` | `production`: a company's own install (below) |

**The public demo follows `main`** (decision 0020): each merge deploys staging first, and the demo only when staging passed, so a broken deploy never reaches the public site. A failed demo deploy fails the run on `main`.

**Only `wasimjalali/useful-brain` deploys staging and the demo.** They're this project's own sites, so in a copy of the repo a push runs CI and deploys nothing, and a manual demo run stops with an error. The gate compares the repository's name instead of a variable, so there's no setting to forget. If this repo is renamed or moved, change the name in the gate step of `deploy.yml` in the same PR, or both stop deploying.

**A push never deploys production** (decision 0030), in any repository.

**Off until the repository variable `DEPLOY_ENABLED` is `true`.** The preview also needs `PREVIEW_DEPLOY_ENABLED` set to `true`, so fleet pushes skip it cleanly until its resources exist. Naming an Environment that doesn't exist makes GitHub create it with no protection rules, so the order matters:

1. `gate` runs first and names no Environment. It maps the event, the chosen target and the repository to `target` (staging, preview or production) and `demo`, and sets those outputs only when `DEPLOY_ENABLED` is `true`; otherwise a push leaves a notice and succeeds, and a manual run fails.
2. `run-ci` calls `ci.yml` when deploys are on, and on every push to `main` either way.
3. `deploy` takes its Environment name from `needs.gate.outputs.target` and runs only when that's set and CI passed. `deploy-demo` runs the same steps (a YAML anchor) on `demo`, and on a push only after `deploy` passed. While the gate is off both are skipped and there's no Environment name to resolve, so no Environment is created and no secret is read.

`deploy` steps, each failing the job on error: check the Environment has `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and the `APP_URL` variable; for production, check the company's values and write them into this checkout's configs (`scripts/production-config.mjs`); `npm ci`; build once (`opennextjs-cloudflare build`); preflight (`scripts/deploy-preflight.mjs`: every D1, R2, KV, queue and Vectorize resource in the target's configs exists, Vectorize has its `acl_group` index, and no database records a migration this commit lacks); forward-only (no file under `migrations/` that existed at the Environment's last successful deploy was changed, renamed or deleted); outside the demo, dictation's speech model (`scripts/dictation-model.mjs` copies what R2 lacks, each file checked by hash, with 3 tries when the network fails; `docs/runbooks/operations.md`); the Worker secrets, so a missing one stops the deploy with nothing changed; D1 migrations, corpus then operations; on the demo, its synthetic data (`.github/actions/demo-data`: the corpus and the 148 people are each loaded only when they differ from the commit's); deploy Ingestion (not on the demo), then Brain, then web, so each Service Binding has its target, each with `--tag <short sha>` and the run URL as `--message`; within about 5 minutes, `GET $APP_URL/api/health` says that both web and Brain run this commit. The old version's 200 doesn't count.

Worker secrets come only from Environment secrets, through `wrangler deploy --secrets-file` (written to `$RUNNER_TEMP`, removed after). It's additive: a secret the Environment doesn't hold stays as it is on the Worker. Brain gets `AI_GATEWAY_TOKEN` with `AI_GATEWAY_ID`, `VERTEX_PROJECT_ID` and `CLOUDFLARE_ACCOUNT_ID` when the token is set outside the demo (all four or the step fails; `docs/runbooks/operations.md`, "Turning on Gemini"); Ingestion gets `VECTORIZE_API_TOKEN` with `CLOUDFLARE_ACCOUNT_ID` when the token is set, and `CONNECTOR_TOKEN_PRIVATE_KEY` and `GOOGLE_DRIVE_SERVICE_ACCOUNT_KEY` when they're set (never on the demo). Web gets `TURNSTILE_SECRET_KEY` outside the demo; staging and production fail without it (decision 0012). Cloudflare credentials are set per step, never for `npm ci`.

**Concurrency:** one run at a time per branch (`deploy-run-<ref>`), so commits normally deploy in push order, plus one group per target on the deploy jobs (`deploy-preview`, `deploy-staging`, `deploy-demo`, `deploy-production`), shared with `ops.yml`. Production runs have their own line (`deploy-run-production`), so one waiting for its reviewers doesn't hold up the pushes to `main`. Both have `cancel-in-progress: false` and `queue: max`: deploys never overlap, a running one is never cut off mid-migration, and later runs queue instead of replacing a pending one. actionlint 1.7.12 doesn't know `queue` yet; run it with `-ignore 'unexpected key "queue" for "concurrency"'`.

**Turning it on** (each a Lane 4 step for Wasim, in order): create the preview resources (`runbooks/preview.md`); create the Cloudflare token(s) from the plan §2; create the `preview`, `staging` and `demo` Environments with the branch rules above and admin bypass off; add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` to each, the preview's Worker secrets to `preview`, and the `APP_URL` variable to each (the preview has no public URL: it runs real models, so before turning it on give it its own token, a hostname and the sign-in guard like staging's: a Turnstile widget for that host, `AUTH_IP_LIMIT` and `LINK_IP_LIMIT`); then set `DEPLOY_ENABLED` to `true` (and `PREVIEW_DEPLOY_ENABLED` to `true` once the preview resources exist) and re-run the latest `main` Deploy run. Staging's `APP_URL` is `https://brain-staging.usefulbuild.com`; its token also needs Workers Routes Edit and Zone Read on that zone for the custom domain.

**Today (decision 0005, 2026-12-12 amendment):** `DEPLOY_ENABLED` is on, preview deploys stay off and no `preview` Environment exists, so fleet branches never read a Cloudflare token. No new fleet branches are made (decision 0021), so the preview path in `deploy.yml` and `ops.yml` is unused until it's removed. `staging` (from `main`) holds the deploy token plus `VECTORIZE_API_TOKEN`, `TURNSTILE_SECRET_KEY` and `E2E_GITHUB_TOKEN` (read-only on a synthetic repo) for the staging write-flow and connector specs (#150, #151). `demo` deploys from `main` with admin bypass off and no reviewer since decision 0020. A ruleset refuses force pushes to `fleet/**`. No `production` Environment exists here yet.

## A company's own install

Decision 0030. The company edits no tracked file: the `production` blocks of the three Wrangler configs are generic, and its values live in the GitHub Environment `production` of its own copy of the repo.

**1. Create the resources** in the company's own Cloudflare account (Workers Paid), signed in with Wrangler. In a new account, open Workers & Pages in the dashboard once first: that gives the account its `workers.dev` subdomain, and without one the first deploy stops partway, at Ingestion's workflow. The app is never served there. Keep the names: the configs bind them, D1 by name. No id is copied anywhere.

```bash
CI=true npx wrangler d1 create useful-brain-corpus-production --jurisdiction eu
CI=true npx wrangler d1 create useful-brain-operations-production --jurisdiction eu
CI=true npx wrangler r2 bucket create useful-brain-sources-production --jurisdiction eu
CI=true npx wrangler queues create useful-brain-ingest-production
CI=true npx wrangler queues create useful-brain-ingest-dlq-production
CI=true npx wrangler queues create useful-brain-approval-resume-production
CI=true npx wrangler queues create useful-brain-approval-resume-dlq-production
CI=true npx wrangler vectorize create useful-brain-production-bge-m3 --dimensions=1024 --metric=cosine
CI=true npx wrangler vectorize create-metadata-index useful-brain-production-bge-m3 --propertyName=acl_group --type=string
```

The bucket's `--jurisdiction eu` is fixed by the config. Create the metadata index before any document goes in. Then make a Turnstile widget (managed) for the app's host in the dashboard.

**2. Create a Cloudflare API token** for that account: Workers Scripts Edit, D1 Edit, Workers R2 Storage Edit, Queues Edit, Vectorize Edit and Account Settings Read; Workers Routes Edit and Zone Read on the zone of the app's domain; Workers KV Storage Read when `OAUTH_KV_ID` is set.

**3. Create the GitHub Environment `production`** with deployment branches and tags limited to `main` and `v*`. In a private repository, Environments need GitHub Pro or Team, and those plans have [no required reviewers](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments) there. So in a private copy nobody has to approve a deploy: the manual run is the gate, and anyone with write access can start one. Give write access only to people who may deploy. Where reviewers are available, add them. It holds:

| Name | Kind | Needed | What it is |
|---|---|---|---|
| `CLOUDFLARE_API_TOKEN` | secret | yes | the token from step 2 |
| `CLOUDFLARE_ACCOUNT_ID` | secret | yes | the account's id |
| `APP_URL` | variable | yes | the app's address, such as `https://brain.example.com`: https, on a domain that's a zone in the account, with no path. The Worker's custom domain, `TURNSTILE_HOSTNAMES` and `PUBLIC_ORIGIN` come from it |
| `TURNSTILE_SITE_KEY` | variable | yes | the widget's site key |
| `TURNSTILE_SECRET_KEY` | secret | yes | the widget's secret key |
| `CONNECTOR_TOKEN_PRIVATE_KEY` and `CONNECTOR_TOKEN_PUBLIC_KEY` | secret and variable | GitHub sync | the two halves of one key pair, both or neither (`runbooks/operations.md`, "Connector token key pair") |
| `OAUTH_KV_ID` | variable | Claude and ChatGPT access | the id `npx wrangler kv namespace create useful-brain-connected-apps-production` prints. An admin still turns access on in Settings |
| `GOOGLE_DRIVE_SERVICE_ACCOUNT_KEY` | secret | Google Drive sync | `runbooks/operations.md`, "Google Drive service account" |
| `VECTORIZE_API_TOKEN` | secret | no | lets a draft's check list the whole index (`runbooks/operations.md`, "Vectorize inventory secrets") |

**4. Set the repository variable `DEPLOY_ENABLED` to `true`.**

**5. Deploy:** in the Actions tab run **Deploy** from a version tag or `main` with target `production`, or `gh workflow run deploy.yml --ref v1.0.0 -f target=production`. A missing or wrong required value stops it before the build, and the message names every one. The first run copies dictation's 284 MB model.

Updating is step 5 again from a newer tag. An older version than the one deployed is refused once it lacks a migration the databases have: roll back with `ops.yml` instead.

To turn an option off, remove its values and deploy. `OAUTH_KV_ID` and `CONNECTOR_TOKEN_PUBLIC_KEY` leave the configs with that deploy. A secret stays on its Worker until `npx wrangler secret delete`, since uploads only add. Disconnect GitHub in Settings before removing its key pair.

## `ops.yml`

Manual jobs (`workflow_dispatch`) behind the same `DEPLOY_ENABLED` gate and the same structure: `gate` checks the inputs and the branch (staging and demo from `main`, production from `main` or a `v*` tag, preview from a `fleet/` branch) and sets `target` only when deploys are on; the job that names an Environment takes its name from `target`. Each run joins the target's deploy queue.

| Job | Does |
|---|---|
| `rollback` | Rolls one Worker (web, Ingestion or Brain) on a target back to a version: the one given, or by default the version live before the current deployment, read from `wrangler deployments list`. Not wrangler's own default, which is the version uploaded before the latest and isn't the previous deployment after an earlier rollback. Then confirms it's live at 100% and checks `/api/health`. It leaves no GitHub deployment record (`deployment: false`), so the forward-only check still compares with the last real deploy. Runbook: `runbooks/rollback.md` |
| `demo-data` | Staging or the demo. Preflight, migrations, builds the corpus locally with no model and replaces the remote corpus in one transaction, checks it matches the build, then seeds the 148 people with a thrown-away random password. Runbook: `runbooks/demo.md` |

## `health.yml`

Every 30 minutes, for each environment the repository variable `HEALTH_CHECKS` names (off without it): `/api/health`, then `/api/health/deep`. A scheduled run fails on a problem the last one didn't have, so GitHub emails it; a manual run fails on any problem. It logs only fixed codes and never names a GitHub Environment. Its token, `HEALTH_CHECK_TOKEN`, is a repository secret, and `deploy.yml` gives it to Brain on every target. Setup and codes: `runbooks/operations.md`, "Health alerts". `scripts/health-workflow.test.ts` runs its scripts.

## `pr-gates.yml`

One job, `pr-gates`, on pull requests only:

- Every non-merge commit has a parseable `Verified:` trailer. Commits already on `main` are skipped: they came through a gated PR, and a squash merge's GitHub-written message carries no trailer.
- The PR adds no file that only served the work: backups, merge leftovers, swap and Finder files, logs outside `fixtures/`, anything under `verify/` or `.claude/worktrees/`, and handoff or scratch notes outside `docs/`. An exception goes in the step's `allow` regex with a reason.

## Rules for the workflows

- No GitHub Actions cache: no `actions/cache`, no `setup-node` `cache:`, and `package-manager-cache: false` on every `setup-node` step.
- Every action is pinned to a commit SHA with its tag in a comment. Every checkout sets `persist-credentials: false`.
- Node comes from `.nvmrc` (22, matching `engines`), and npm 10 comes with it.
- Write the lockfile with npm 10: `npx npm@10.9.9 install --package-lock-only --ignore-scripts` (the version in `packageManager`). npm 11 can leave out entries npm 10 needs, and then `npm ci` fails here. On another npm, `engines` makes an install print an `EBADENGINE` warning and carry on. Nothing on a laptop blocks a bad lockfile, CI's `npm ci` does.
- `npm ci` sets `RCLONE_EXECUTABLE` so the `rclone.js` postinstall doesn't download a binary.
- A guide's byte budget is its size when it was adopted. It grows only through a rules PR that raises the number in `ci.yml`.

## Local hooks

`npm install` runs `prepare`, which points `core.hooksPath` at `.githooks/` (skipped when there's no `.git`). `.githooks/commit-msg` refuses a commit without a parseable `Verified:` trailer, then chains to the global and the repo's own `commit-msg` hooks (`.githooks/chain.sh`).

## Required checks

`main` uses classic branch protection that requires `ci` and `pr-gates` (set 2026-12-10). It applies to admins too (`enforce_admins`, on since 2026-12-10). `require_last_push_approval` is off, because every agent pushes as the owner's account. `.github/rulesets/main.json` is the equivalent ruleset, kept as a reference and not applied, so the two never stack. Auto-merge: `gh api -X PATCH repos/<owner>/<repo> -F allow_auto_merge=true`. A new job joins `ci`'s `needs`, never the ruleset.

## Reading results

`gh pr checks <n>` for the summary, `gh run view <id> --log-failed` for the failing step. Re-run rules: `VERIFY.md` §4.
