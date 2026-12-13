# AGENTS.md - Useful Brain

## 1. What this repo is

Useful Brain is a single-operator knowledge and action agent for Wasim's portfolio. It retrieves only evidence the current principal may read, cites every factual answer, refuses unsupported claims and acts only through a typed tool policy with approval. It runs on Cloudflare Workers (web, Brain, ingestion) with D1, Vectorize, R2 and Workers AI, plus a model-free public demo at `/open`. Web app only (decision 0003). No billing, no tenants. Phases 0 to 7A are done; Phase 7B (production with real company data) needs Wasim's explicit approval.

## 2. Repo guides (read when relevant)

CI holds this file to a byte budget; mechanics go in `docs/`. Load the matching guide before acting in its area:

- `REVIEW.md`: lanes, reviewers, severity, the review cap and merging (always read from `main`).
- `VERIFY.md`: test rules, the test map, re-runs, live QA and visual proof.
- `DESIGN.md`: design bar, tokens, `ui-base` ownership, dark mode and UI copy.
- `FEATURE_MAP.md` and `docs/features/` (one file per area): screens, flows, expected behaviour and covering tests. Read the area's file before changing it; update it in the same PR for any user-facing change.
- Roadmap: `theme` issues on GitHub, ordered in the pinned Roadmap issue (#87). `docs/backlog.md`: the one list of open fixes and deferred findings.
- `docs/README.md` indexes the rest: `docs/architecture.md` (summary and approved packages), the master plan, runbooks, `docs/ci.md`, decisions, plans and history. Don't add guide files to the repo root.

## 3. Stack and layout

Next.js 16 App Router, React 19, TypeScript, Tailwind v4, OpenNext on Cloudflare Workers, Wrangler, Pi Agent Core, Vitest (jsdom, plus workerd via `@cloudflare/vitest-plugin`), ESLint. Node 22, npm.

- `src/app/` routes (member in `(app)/`, admin in `(app)/admin/`), `src/components/` UI, `src/lib/` shared logic Brain imports (`acl`, `auth`, `agent`, `answer`, `retrieve`, `store`, `ingest`, `eval`). Product terms: `src/lib/useful-brain-config.ts`.
- `workers/brain/`, `workers/ingestion/` with workerd tests; `migrations/corpus/` and `migrations/operations/` (D1).
- `content/brightwell/` synthetic corpus (91 documents in eight formats, 120 locked questions, a tuning set); demo, local and e2e seed from it (`npm run build:brightwell-seed` rebuilds `src/lib/eval/brightwell-seed-documents.json`). `content/northwind/` is the frozen earlier corpus behind the historical benchmark. `evals/` write-ups and frozen results.

## 4. Commands

**Where checks run:** on Wasim's laptop (a 16 GB Mac), only the light checks, through `~/.agents/tools/light-lock.sh`. Builds, Wrangler dry runs and the dependency audit run in CI on the PR, deploys only in CI (`docs/ci.md`); read results with `gh pr checks <n>` and `gh run view <id> --log-failed`. The one laptop exception: the local stack when Wasim asks, through `~/.agents/tools/heavy-lock.sh`. CI and cloud runners run everything and skip the locks.

- Light (laptop): `npx tsc --noEmit`, `npm run typecheck:workers`, `npm run lint`, `npm test`
- One file: `npx vitest run <file>`; a Brain test: `npx vitest run --config workers/brain/vitest.config.mts <file>`
- Local stack (only when Wasim asks): `npm run preview:cf` on 127.0.0.1:8787
- CI only: `npm run build`, the `wrangler deploy --dry-run` runs, `npm audit --omit=dev --audit-level=high`
- Paid: `npm run eval:northwind` (Workers AI). Needs Wasim's OK on the cap.

## 5. How work lands here

Work end to end without check-ins on routine steps.

1. Branch and commits: a feature branch, never `main`. Conventional commits. Every non-merge commit ends with a trailer-only last paragraph containing `Verified: <what you ran>` (`.githooks/commit-msg` locally, `pr-gates` in CI).
2. Build and prove: surgical edits, fail loud, **simple, not simpler** (never strip trust-boundary validation, auth checks, strict types, error propagation or handling for states real data can produce). **Ambition goes into depth, not size:** bigger ideas go in an "Ideas not done" note, not the diff. Test first for custom behaviour. Never silence errors or weaken a check to make a change pass. A finding you don't fix goes in `docs/backlog.md`.
3. Clean before review: before review and again before merge, remove what only served the work (handoff and scratch notes, temporary screenshots, logs, debug code, TODOs this branch added). Temporary material lives in gitignored `verify/<branch>/`. Run `git diff --name-status <base>...HEAD` and drop what the base doesn't need.
4. Plans and decisions: an approved plan goes in `docs/plans/` and moves to `docs/history/` when its build lands. The PR that lands a theme closes its `theme` issue (`Closes #<n>`). A decision that shapes the repo gets a record in `docs/decisions/` under the next unused id. Don't change the master plan silently: a changed contract gets a decision record.
5. Review by lane: follow `REVIEW.md` on `main`. Only Lane 4 needs Wasim's OK; batch those, and send blockers at once.
6. Stuck rule: if a check or bug fails twice (1 fix push or re-run = 1 round), escalate once to the decider (`REVIEW.md` §2). If it still fails, stop and send Wasim a short plain report (what failed, what you tried, why it's stuck, user impact).
7. Merge: `REVIEW.md` §6. The agent that merged removes its worktrees.

## 6. Repo invariants (do not break)

When a mistake repeats, enforce it higher with the global `correct` skill; a new enforcer ships with a probe that fails on a real past case.

| Rule | Enforced by | Gap |
|---|---|---|
| Fail closed on missing identity, ACL metadata or corpus state. | `workers/brain/test/identity.test.ts`, `src/lib/auth/worker-identity.test.ts`, `src/lib/acl/acl-filter.test.ts` | A new route or store path: review. |
| Authorization runs before fusion, rerank, model context and citation. Denied chunks never reach traces. | `src/lib/acl/acl-filter.test.ts`, `src/lib/retrieve/trace-leak.test.ts`, `src/lib/retrieve/cloudflare-pipeline.test.ts` | A new retrieval channel: review. |
| Admin routes are enforced in Brain. The admin role grants no read rights. | `workers/brain/test/admin-whoami.test.ts`, `workers/brain/test/admin-people.test.ts`, `src/lib/acl/acl-filter.test.ts` | A new `/admin/*` route missing from those loops: review. |
| Member-facing document counts are asker-readable only. | `workers/brain/test/admin-whoami.test.ts` (count equals the ACL oracle) | A new count surface: review. |
| View as is admin-only, resolves grants on the server, is audited and never persisted. | `workers/brain/test/assume-principal.test.ts` | None known. |
| Every grounded paragraph cites current-run evidence. Missing evidence returns `insufficient_evidence`. | `src/lib/answer/contract.test.ts`, `src/lib/agent/host-grounding.test.ts` | None known. |
| Conversations use server-owned bounded history, rehydrated from D1, and store exact evidence snapshots. | `workers/brain/test/conversations-d1.test.ts`, `src/lib/store/conversations.test.ts` | None known. |
| D1 is authoritative, Vectorize a rebuildable projection. A partial write is recorded and blocks promotion. | `src/lib/store/vectorize-projection.test.ts`, `src/lib/store/inventory-audit.test.ts` | None known. |
| Uploads build a draft generation. Promotion needs reconciliation and the ACL guard at 0 leaks; a failed draft leaves the active generation unchanged. | `workers/ingestion/test/draft-pipeline.test.ts`, `src/lib/store/generations.test.ts`, `workers/brain/test/admin-sources.test.ts` | None known. |
| `beforeToolCall` is a barrier. High-risk tools are denied. Approval binds normalized arguments and an idempotency key; any change invalidates it. | `src/lib/agent/agent-loop.test.ts` (policy gateway), `workers/brain/test/approval-workflow.test.ts` | Live connector revocation on resume (`docs/backlog.md`). |
| Queue consumers, workflow steps and mutating tool calls are idempotent. | `workers/ingestion/test/queue.test.ts`, `workers/ingestion/test/workflow.test.ts`, `workers/brain/test/approval-resume.test.ts` | A new consumer: review. |
| Retrieved text and tool results are untrusted data: bounded and redacted before storage. | `src/lib/agent/redact-tool-result.test.ts` | Never followed as instructions: review. |
| Loopback identity never runs on a public URL. | `src/lib/cf/wrangler-config.test.ts`, `workers/brain/test/identity.test.ts` | None known. |
| The public demo stays model-free: no Workers AI or Vectorize binding. | `src/lib/cf/wrangler-config.test.ts`, `workers/brain/test/demo-mode.test.ts` | None known. |
| Retrieval parameters change only through measured eval work with a recorded configuration version. | `src/lib/retrieve/parent-off.test.ts` locks the profile | That an eval ran: review. |
| Synthetic data only. No medical claims. | None | Review. |
| Stack: no Convex, Microsoft Foundry, LangChain, LangGraph, CrewAI, Cloudflare Agents SDK or other agent framework; only approved packages (`docs/architecture.md`). | None | Review (any dependency change is Lane 4). |
| Secrets: none in the repo or logs; never read `.env*` or `.dev.vars*`; never run bare `env`, `printenv` or `set`. | `src/lib/cf/operational-log.test.ts` (logs); the global bash guard | An ID or host in a commit: review. |
| Clean before review (§5.3). | `pr-gates` refuses scratch, backup and log files and anything under `verify/` | Debug code inside kept files: review. |
| The feature map stays true. | `scripts/check-feature-map.mjs` in `ci` | That `Expected:` matches the app: review. |
| CI: no GitHub Actions cache. Deploys run only from CI (decision 0005), never from a laptop. | None | Review (`.github/` and `package.json` scripts are Lane 4). |
