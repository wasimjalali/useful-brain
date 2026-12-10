# How CI runs

CI holds only the must-haves. Two workflows run on pull requests into `main` and `fleet/**`, and `ci.yml` also runs on pushes to `main`. A PR stacked on another feature branch gets CI once it's retargeted. A new push cancels the PR's older run (runs are grouped by PR number); runs on `main` always finish.

## `ci.yml`

| Job | Runs |
|---|---|
| `check` | `npx tsc --noEmit`, `npm run typecheck:workers`, `npm run lint`, `npm test` (Vitest in jsdom, then the Brain and Ingestion workerd suites). Then the docs steps: byte budgets on `AGENTS.md`, `REVIEW.md` and `VERIFY.md`; `node scripts/check-feature-map.mjs FEATURE_MAP.md` (every E2E spec named); `node --test scripts/check-feature-map-test.mjs` |
| `build` | `npm run build`, `wrangler deploy --dry-run` for Brain and Ingestion in `development` and `staging`, then the dependency audit: it reads `npm audit --omit=dev --json` and fails on any high or critical advisory. Only a missing report (the registry's audit endpoint down) degrades to a warning, after 3 tries |
| `e2e` | the UI suite (`npm run test:e2e`, `playwright.config.ts`) in the Playwright image that matches the pinned `@playwright/test`: it builds the app, boots the model-free demo stack on 127.0.0.1 (`scripts/e2e-stack.sh`), then shoots every screen in light and dark at 1440px against the committed Linux baselines, with an axe check on each. Uploads `e2e-report` (the HTML report) and `e2e-screenshots` (every screen's image, plus expected, actual and diff for a failure) |
| `ci` | the roll-up: green only when `check`, `build` and `e2e` all passed. A failed, skipped or cancelled job makes it red |

`npm run lint` includes the ui-base token check (`lint:tokens`).

## The e2e baselines

The baselines live in `e2e/visual.spec.ts-snapshots/` and are made only on Linux, in CI, never on a Mac (`pr-gates` refuses macOS and Windows images). A PR that changes the look on purpose regenerates them:

1. `gh workflow run ci.yml --ref <branch> -f update-baselines=true`. The `e2e` job rewrites every baseline, uploads them as the `e2e-baselines` artifact, then runs the normal check against them on a fresh stack. Nothing is committed from CI.
2. `gh run download <run-id> -n e2e-baselines -D e2e/`, check the images, and commit them, so the diff shows in the PR.
3. The PR's own `e2e` run must pass against them.

Dynamic text (dates, weekdays, relative times, durations, clock times and ids) is masked with a fixed placeholder before each shot (`e2e/support.ts`). The axe check holds each screen to its entry in `KNOWN_AXE` (`e2e/visual.spec.ts`): a new issue fails, and so does a fixed one until its entry is lowered, so the list only shrinks.

## `pr-gates.yml`

One job, `pr-gates`, on pull requests only:

- Every non-merge commit has a parseable `Verified:` trailer. Commits already on `main` are skipped: they came through a gated PR, and a squash merge's GitHub-written message carries no trailer.
- The PR adds no file that only served the work: backups, merge leftovers, swap and Finder files, logs outside `fixtures/`, anything under `verify/` or `.claude/worktrees/`, and handoff or scratch notes outside `docs/`. An exception goes in the step's `allow` regex with a reason.

## Rules for the workflows

- No GitHub Actions cache: no `actions/cache`, no `setup-node` `cache:`, and `package-manager-cache: false` on every `setup-node` step.
- Every action is pinned to a commit SHA with its tag in a comment. Every checkout sets `persist-credentials: false`.
- Node comes from `.nvmrc` (22, matching `engines`).
- `npm ci` sets `RCLONE_EXECUTABLE` so the `rclone.js` postinstall doesn't download a binary.
- A guide's byte budget is its size when it was adopted. It grows only through a rules PR that raises the number in `ci.yml`.

## Local hooks

`npm install` runs `prepare`, which points `core.hooksPath` at `.githooks/` (skipped when there's no `.git`). `.githooks/commit-msg` refuses a commit without a parseable `Verified:` trailer, then chains to the global and the repo's own `commit-msg` hooks (`.githooks/chain.sh`).

## Required checks

`main` uses classic branch protection that requires `ci` and `pr-gates` (set 2026-12-10). `.github/rulesets/main.json` is the equivalent ruleset, kept as a reference and not applied, so the two never stack. Auto-merge: `gh api -X PATCH repos/<owner>/<repo> -F allow_auto_merge=true`. A new job joins `ci`'s `needs`, never the ruleset.

## Reading results

`gh pr checks <n>` for the summary, `gh run view <id> --log-failed` for the failing step. Re-run rules: `VERIFY.md` §4.
