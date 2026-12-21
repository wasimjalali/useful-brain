# REVIEW.md - Useful Brain

## 1. How an agent runs a review

Always read this file from `main`, never from the PR branch. When the PR is ready and CI is green, pick its lane, start the lane's fresh-context reviewer(s) and point them at this file on `main` and the PR diff. Each reviews the whole PR once, drops findings the code doesn't bear out and posts its verdict on the PR. Focus on real bugs, security holes and broken invariants, not style. When the same class of defect recurs, propose a fix at the source (a type, a lint rule, a test) instead of adding rounds.

## 2. Lanes and reviewers

A mixed diff takes the highest lane it touches. Lanes 1 to 3 never wait on Wasim (fleets: below): a strong review stands in for him.

| Lane | When it applies | To merge |
|---|---|---|
| 1. Low | Non-policy docs, copy, tests outside Lane 3 paths, tiny scoped fixes | CI green + author self-check |
| 2. Normal | Features, UI, refactors, non-sensitive API or state changes | CI green + 1 fresh-context review (below) with no open Critical/High + live QA planned (user-facing: it runs on staging after the merge) + the area's `docs/features/` file updated |
| 3. High | Any Lane 3 path (§3), with no Lane 4 item | CI green + 2 fresh-context reviews (below) with no open Critical/High |
| 4. Wasim's OK | Any Lane 4 item (§3) | Everything Lane 3 needs + Wasim's yes on the PR's content |

**Reviewers.** The agent that owns the PR picks each reviewer's model and effort to fit the change, and names them in the PR. Defaults are in `~/.agents/docs/models/current.md`; without it, choose within these limits:

- A reviewer starts in a fresh context and wrote none of the PR.
- Reviewers are Opus, Sonnet or Neon; others, never Fable, only take the second seat.
- Lane 2: a different model from the builder (Sonnet reviews Opus's work, Opus reviews Sonnet's).
- Lane 3 and 4: two different models, neither the builder's (a fresh run of it only if no other provider is up).
- Effort: medium for most, high for a tough one. If you can't meet these, stop and tell Wasim.

**Fleet reviews.** A fleet is a `fleet/<topic>` branch and the PRs that merge into it. Other PRs into `main` keep per-PR reviews.

- PRs into a fleet merge on green `ci` and `pr-gates`, with no reviewer. A PR with a Lane 4 item still needs Wasim's recorded yes. The builder still updates the area's `docs/features/` file; live QA moves to the fleet.
- The fleet's PR into `main` gets two reviews at once when it's open and green, by two reviewers picked as for Lane 3: one hunts bugs in the full diff (§5), the other checks the outcome (every issue is solved for the user, nothing is half-done). Rounds follow §4; fixes land on the fleet branch.
- The fleet's PR into `main` needs Wasim's yes on its content.

## 3. Lane 3 and Lane 4

**Lane 3 paths** (reviewers, no human): `workers/brain/src/` (identity, ACL, retrieval, tool policy, approvals), `workers/ingestion/`, `src/lib/acl/`, `src/lib/retrieve/`, `src/lib/agent/`, `src/lib/answer/` (prompts and the grounding contract), `src/lib/store/`, `src/lib/ingest/`, `src/lib/connectors/`, `migrations/`, `src/lib/eval/` and `evals/` results, and new or changed property tests. A prompt or retrieval change carries committed eval results.

**Lane 4 (Wasim's OK)**, a PR that touches any of:

1. The referee: `.github/`, `.githooks/`, `vitest.config.ts`, `workers/*/vitest.config.mts`, `eslint.config.mjs`, `tsconfig*.json`, existing check scripts, `package.json` `scripts`, or any check-weakening change (a deleted or skipped test, a lint-disable, a raised threshold, timeout or retry count). Adding or tightening a test is not Lane 4.
2. The rules: `AGENTS.md`, `REVIEW.md`, `VERIFY.md`, `docs/decisions/`.
3. Secrets and trust boundaries: auth and identity code (`src/lib/auth/`, `src/proxy.ts`, `src/app/api/auth/`, identity resolution in Brain), `wrangler*.jsonc` and `workers/*/wrangler*.jsonc`, `open-next.config.ts`, `next.config.ts`, security headers, and any dependency change (`package.json` dependencies, overrides or the lockfile).
4. Money and irreversible steps: paid runs (`npm run eval:northwind` and other Workers AI campaigns), a migration that isn't purely additive, manual deploys, new Cloudflare resources or paid tiers, deleting data, real outbound messages.
5. The plan: a deviation from `docs/useful-brain-master-plan.md` or an approved plan, and Phase 7B (real company data, a production resource set, production traffic, retiring legacy resources).

**How to ask Wasim:** Lane 4 items never stop other work. Build them, then bring them in one batch; anything blocking goes to him at once, on its own. Each item is a short plain note (what changed, why, the benefit, your recommendation), options first. Record his yes on the PR.

## 4. Severity and the review cap

- Critical / High (blocks merge): breaks a core flow, shows wrong data or takes a wrong action, an ACL leak, a security, privacy, money or data-loss risk, or a broken invariant or check. Each needs a concrete failure scenario (this input or state, that wrong result); without one it's Medium at most.
- Medium: a real edge-case bug that doesn't break the main flow. Fix it if small, otherwise file a `backlog` issue and merge. Never a reason for another round.
- Low / Nit: style, naming, polish. At most 2 per review; never blocks.
- A problem in code the PR didn't change becomes a `backlog` issue, unless the PR makes it reachable.

**At most 3 rounds:**

1. Full review by the lane's reviewers.
2. After the fix, each reviewer who raised a Critical/High checks only the new commits and confirms their own findings are closed. A new finding counts only if it's Critical/High and the fix caused it. A builder who disputes a finding sends that reviewer evidence, never dismisses it alone.
3. A Critical/High still open gets **one Fable round** (xhigh) with the finding, the diff and both sides' notes. Real: Fable investigates and fixes it, then a fresh Opus reviews that fix. Not real: Fable dismisses it with a reason. Still open: send Wasim the stuck report.

## 5. What to check (in order)

1. Security and isolation: identity fails closed, ACL before fusion, rerank, model context and citation, no denied chunk in a trace, admin grants no read rights, no secrets or hosts.
2. Logic and concurrency: run locks, idempotency keys, approval binding, generation state transitions, client and server drift.
3. Error handling: no silent `catch` or fallback values hiding upstream bugs; a partial D1 and Vectorize write is recorded.
4. Check integrity: every edited, skipped or deleted test, lint rule or workflow is explained in the PR body.
5. Schema, prompts and retrieval: forward-only migrations; prompt or retrieval edits carry committed eval results and a recorded configuration version.
6. Scope and simplicity: what was asked, without unrelated refactors, shallow pass-throughs, debug leftovers or temporary files (`AGENTS.md` §5.3).
7. Test value: each new test protects a behaviour nothing else covers, at the lowest layer that can catch it (`VERIFY.md` §2). A "missing test" finding names the untested behaviour and its layer, or it's a nit.

## 6. Output format and merging

Every finding cites `file:line`, severity and the exact failure mode. Close with a 2-to-4-line "Checked & OK" note naming the riskiest areas inspected and cleared (never a bare "looks good"). For Lane 3 and 4, also state the one fact the change is safe because of and how far it was proven (the `blast-radius` ladder: said, pointed at the line, walked, ran, reproduced in the app).

Merge the exact reviewed head once the lane is satisfied: `gh pr merge <n> --auto --squash --match-head-commit <sha>`. Into a fleet, wait for green CI first: `--auto` merges there at once, even on red. Before any later push, run `gh pr merge <n> --disable-auto`; re-arm on green CI, after a reviewer (if the lane has any) checks the new commits. Never `--admin`. If a merge breaks staging or the demo, revert it through a PR.
