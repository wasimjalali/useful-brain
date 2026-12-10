# How CI runs

CI holds only the must-haves. Two workflows run on pull requests into `main` and `fleet/**`, and `ci.yml` also runs on pushes to `main`. A PR stacked on another feature branch gets CI once it's retargeted. A new push cancels the PR's older run (runs are grouped by PR number); runs on `main` always finish.

## `ci.yml`

| Job | Runs |
|---|---|
| `check` | `npx tsc --noEmit`, `npm run typecheck:workers`, `npm run lint`, `npm test` (Vitest in jsdom, then the Brain and Ingestion workerd suites). Then the docs steps: byte budgets on `AGENTS.md`, `REVIEW.md` and `VERIFY.md`; `node scripts/check-feature-map.mjs FEATURE_MAP.md --no-e2e`; `node --test scripts/check-feature-map-test.mjs` |
| `build` | `npm run build`, `wrangler deploy --dry-run` for Brain and Ingestion in `development` and `staging`, then the dependency audit: it reads `npm audit --omit=dev --json` and fails on any high or critical advisory. Only a missing report (the registry's audit endpoint down) degrades to a warning, after 3 tries |
| `ci` | the roll-up: green only when `check` and `build` both passed. A failed, skipped or cancelled job makes it red |

`npm run lint` includes the ui-base token check (`lint:tokens`). There's no E2E job yet: when Playwright lands (theme issue #98), add an `e2e` job to `ci`'s `needs` and drop `--no-e2e` from the feature map check.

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
