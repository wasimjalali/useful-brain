# How CI runs

One workflow, `.github/workflows/ci.yml`, runs on every pull request (into `main` or a `fleet/**` branch alike) and on pushes to `main`. A new push cancels the branch's older run; runs on `main` always finish.

## Jobs

| Job | Runs |
|---|---|
| `typecheck` | `npx tsc --noEmit`, `npm run typecheck:workers` |
| `lint` | `npm run lint` |
| `unit` | `npm test`: Vitest in jsdom, then the Brain and Ingestion workerd suites |
| `build` | `npm run build`, then `wrangler deploy --dry-run` for Brain and Ingestion in `development` and `staging` |
| `audit` | `npm audit --omit=dev --audit-level=high`, retried 3 times; only a registry outage degrades to a warning |
| `pi-spike` | install, typecheck and test `spikes/phase-0-pi-worker` |
| `docs` | byte budgets on `AGENTS.md`, `REVIEW.md` and `VERIFY.md`; `node scripts/check-feature-map.mjs FEATURE_MAP.md --no-e2e`; `node --test scripts/check-feature-map-test.mjs` |
| `ci` | the roll-up: green only when every job above passed. A skipped or cancelled job makes it red |
| `pr-gates` | pull requests only: every non-merge commit has a `Verified:` trailer; no scratch, backup, log or `verify/` file is added; changes to existing checks are flagged in the job summary for the PR body to explain |

There's no E2E job yet. When Playwright lands (theme issue #82), add an `e2e` job to `ci`'s `needs` and drop `--no-e2e` from the feature map check.

## Rules for the workflow

- No GitHub Actions cache: no `actions/cache`, no `setup-node` `cache:`, and `package-manager-cache: false` on every `setup-node` step.
- Every action is pinned to a commit SHA with its tag in a comment. Every checkout sets `persist-credentials: false`.
- Node comes from `.nvmrc` (22, matching `engines`).
- `npm ci` sets `RCLONE_EXECUTABLE` so the `rclone.js` postinstall doesn't download a binary.
- A guide's byte budget is its size when it was adopted. It grows only through a rules PR that raises the number in `ci.yml`.

## Local hooks

`npm install` runs `prepare`, which points `core.hooksPath` at `.githooks/` (skipped when there's no `.git`). `.githooks/commit-msg` refuses a commit without a parseable `Verified:` trailer, then chains to the global and the repo's own `commit-msg` hooks (`.githooks/chain.sh`).

## Required checks

`.github/rulesets/main.json` requires `ci` and `pr-gates` on the default branch and allows squash merges only. It's committed but not applied yet. Apply it once with `gh api -X POST repos/<owner>/<repo>/rulesets --input .github/rulesets/main.json`, and turn on auto-merge with `gh api -X PATCH repos/<owner>/<repo> -F allow_auto_merge=true`. Add a new job to `ci`'s `needs`, never to the ruleset.

## Reading results

`gh pr checks <n>` for the summary, `gh run view <id> --log-failed` for the failing step. Re-run rules: `VERIFY.md` §4.
