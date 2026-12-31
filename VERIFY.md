# VERIFY.md - Useful Brain

## 1. Verification principle

Never call a change done from reading code alone. Prove it with automated checks and, for user-facing work, the running app, and report the exact commands and results. Say which check you skipped and why. When a bug escapes, add a test so it can't return. Where checks run: `AGENTS.md` §4, `docs/ci.md`.

## 2. What tests to write

- Vitest: component and logic tests in jsdom (`*.test.ts(x)` next to the code) and workerd tests for Brain and Ingestion (`workers/*/test/`), which run real D1 migrations in-process.
- Playwright (`e2e/`) on the model-free demo stack: `visual.spec.ts` for each screen's look and axe, and the member and admin flow specs. Writes the demo refuses (sign-in, upload, approve, invite) stay at a lower layer until the write-flow specs land (#150).
- Property tests for parsers, chunking, ACL predicates and state logic. Differential tests when swapping a system (an embedder, a store, a model path).

Test rules:

- One test per behaviour, at the lowest layer that can catch it.
- Extend an existing case table or property before adding a new example test.
- Name a test after the behaviour, never a review round or issue number.
- No wall-clock assertions or fixed sleeps; use a fake clock or an operation count.
- A bug fix shows its regression test failing on the old code (say how in the PR body or the `Verified:` trailer), then passing with the fix.
- Test data is synthetic Brightwell only.
- Playwright: 1440px, phones 390px. Linux baselines change only through CI's `update-baselines` job (`docs/ci.md`), never from a Mac. `KNOWN_AXE` only shrinks. Specs run by file name on one worker: one that adds chats or activity sorts after `visual.spec.ts` or signs in its own visitor.

**The test map.** Catch each bug at the lowest group that can: A, the light checks; B, CI's `build` and `e2e` jobs; C, staging and the demo after a deploy, or a paid eval.

## 3. Booting and driving

- Local stack (laptop only when Wasim asks, heavy lock): `npm run preview:cf` serves web, Brain and Ingestion on 127.0.0.1:8787 as the loopback admin. Applies local D1 migrations first (`npm run db:local`).
- Corpus: seed Brightwell, don't upload it (operations runbook): the promote guard matches seeded `bw_*` ids.
- People: `DEMO_PASSWORD=<pw> npm run seed:demo` seeds them locally.

## 4. Checks by change type, and re-runs

- Any code change: the light checks (`AGENTS.md` §4).
- Wrangler config or bindings: the dry runs in CI, and `src/lib/cf/wrangler-config.test.ts` locally.
- Prompt, retrieval or model change: a paid eval (needs Wasim's OK on the cap). Brightwell runs on `live-brightwell-eval.ts` (`evals/README.md`). Follow the global `evals` skill; commit results under `evals/results/<date>-<topic>/` and the write-up under `evals/`. Never tune on the locked 120 questions; use a tuning set (`content/brightwell/tuning-questions.json`).

**Narrow to fix, wide to prove, once.** The full suite is the proof and runs once, on the final commit, as the PR's own CI run.

1. While coding, run only what you touch (`npx vitest run <file>`).
2. Before every push, run the light set once, with the `Verified:` trailer already in the commit.
3. Push once with every fix batched; don't push while a run on the branch is still going.
4. On a failure, read the log first. No test results (cancelled, install or runner failure): re-run the failed job once. A test failed: re-run it on the same commit. Fails again: real, fix it. Passes: flaky; file a `backlog` issue with the run link. Never add retries or edit a test just to pass.

## 5. Release, live QA and visual proof

- **Staging**, `https://brain-staging.usefulbuild.com`: a ship loop's production, real models. **Demo**, `https://brain.usefulbuild.com`: public, no model. Both: synthetic data.
- **Install:** a company's own, `RUNTIME_ENV=production` (`docs/ci.md`). Ours is Phase 7B, not open.
- **Release:** each push to `main` runs `deploy.yml`: CI, staging, demo. Several merges: wait for the last run. No PR previews.
- **Running commit:** `gh run list --workflow deploy.yml --branch main`, then `gh run view <id> --json headSha,jobs`: the newest whose `deploy` job passed (demo: `deploy-demo`), unless a later one failed mid-deploy or Ops rolled back (its log has the `tag`). Note it before a ship loop's first merge; the release review starts there.
- **Live QA:** once per ship loop (or user-facing PR merged alone), on staging (`live-qa`), by a non-builder: each PR's `Check on production` steps ("not visible" if none), one cited answer, one refusal. Demo-only: the demo.
- **QA may write** on staging as its user, synthetic data only, named `QA`, then undone (tickets can't be). Never disconnect a connector or replace its token. Demo: only its own chats.
- **Proof:** `Live QA: PASS - <what you did>` (or `FAIL` and its issue) on each PR, with the reel's path in `verify/<branch>/qa/`.
- **Visual proof** (UI): the `e2e` job's screenshots; `/open` must also read on a phone.
