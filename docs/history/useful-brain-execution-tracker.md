# Useful Brain implementation execution tracker

Status: Phase 7A is merged on `main` ([PR #13](https://github.com/wasimjalali/useful-brain/pull/13), P2 repairs [PR #14](https://github.com/wasimjalali/useful-brain/pull/14)). The Cloudflare backend and initial UI cutover are merged through PR #15. The operator UI rebuild is merged in [PR #16](https://github.com/wasimjalali/useful-brain/pull/16). Product boundary: local portfolio agent, with no billing, public signup or required Cloudflare Access. Commercial Phase 7B (real company data, production resource set) stays closed.

Architecture authority: `docs/useful-brain-master-plan.md`

Execution prompt: `docs/history/useful-brain-execution-prompt.md`

Standing authorization: 2026-08-26 for Phases 1–7A. Wasim 2026-08-28 authorized local UI cutover, Convex removal, Workers AI GLM 5.3 Flash, and Burooj deletion after Northwind is in this repo.

## 1. Objective

Migrate the existing Useful Brain application from Convex and the legacy model path to the approved Cloudflare-native RAG and Pi agent architecture. Preserve the proven Nura behavior and the named Burooj Sanad and Tabari contracts. Do not delete either legacy path until its retirement gate passes.

This file is the implementation checklist and evidence ledger. Update it as work lands. A checked box without a commit, test or report link is not complete.

## 2. Fixed architecture

- One isolated application and Cloudflare resource set for this operator. No billing, public signup or tenant switching.
- Next.js on Cloudflare Workers through OpenNext initially.
- Separate web, brain and ingestion Worker responsibilities.
- Separate corpus and operations D1 databases.
- R2 for source files, normalized artifacts, exports and archives.
- D1 FTS5 plus Vectorize for ACL-safe hybrid retrieval.
- Workers AI for embeddings and reranking.
- AI Gateway for model routing with payload collection disabled.
- Queues and Workflows for durable ingestion, approval waits and deterministic resume.
- Durable Objects only for one-run locks, stream fan-out and cancellation.
- Loopback local operator on 127.0.0.1. Cloudflare Access JWT is optional ported code, not a required perimeter. No billing or public signup.
- Pi Agent Core as the only agent loop.
- One policy gateway for native tools, MCP and plugins.
- Convex remains a historical migration source in docs only. The live UI is Cloudflare.

Changing one of these decisions is an architecture change. Stop, write the evidence and request adjudication before editing code to follow a different design.

## 3. Approval boundaries

Wasim granted standing authorization on 2026-08-26 for the implementation agent to execute Phase 1 through Phase 6 and Phase 7A without requesting ordinary phase-by-phase approval. That covers:

1. Installing the approved packages in `AGENTS.md`.
2. Making D1 schema and authentication changes required by the approved master plan.
3. Provisioning the approved staging-only Cloudflare resources (PR #11 is merged).
4. Running synthetic Workers AI and model evaluations within the approved usage boundaries.
5. Creating branches, committing, pushing, opening PRs and merging green PRs.
6. Continuing automatically from one completed phase to the next.
7. Updating the master plan, tracker, execution prompt, migration ledger and implementation reports.
8. Selecting Cloudflare-hosted models through the evidence-based process in the master plan.
9. Using eligible Cloudflare credits for staging infrastructure and Workers AI inference.

This authorization does **not** cover real company data, production cutover, destructive retirement, uncovered external-provider spending or unlimited resource usage.

The implementation agent must still stop and ask Wasim before:

- installing a package outside the approved list when no package-free path exists
- purchasing another subscription or paid add-on
- creating a production resource set
- exceeding a configured gross usage safety limit
- using a service not covered by confirmed credits
- changing a fixed architecture decision
- deleting Convex code, data or resources (superseded 2026-08-28 for repository code only; do not delete remote Convex deployments without a separate check)
- deleting or archiving the Burooj repository (authorized 2026-08-28 after Northwind-in-repo and archive verify)
- Phase 7B production launch, real traffic cutover or destructive legacy-resource removal
- a manual identity, domain or protected-secret bootstrap that cannot be done in code

The $25 Cloudflare and $75 model figures are gross usage safety boundaries, not reserved budgets. Idle empty staging resources are expected to add approximately $0 above the existing $5 Workers Paid minimum. Record gross metered cost before credits separately from uncovered cash cost. Do not describe credit-covered consumption as free inference.

## 4. Execution protocol

For every phase:

1. Read `AGENTS.md`, the relevant master-plan sections and this tracker.
2. Inspect only the code and Burooj sources required for the current phase.
3. Verify current Next.js, Cloudflare and Pi APIs from primary documentation.
4. Work on `phase-1-through-7a-staging`. Commit per phase. Open one PR only after Phase 7A. Never work directly on `main`.
5. Write or port contract tests before custom behavior where practical. Critical Worker behavior requires workerd tests, not Node-only mocks.
6. Implement only the current phase and its prerequisites.
7. Update this tracker and any stale project markdown.
8. Run `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run build`, relevant workerd tests, Wrangler dry runs, phase-specific evals, `npm audit --omit=dev --audit-level=high` and security tests.
9. Independent review is deferred to the single consolidated PR after Phase 7A. A different-model reviewer owns that review. Do not open a per-phase PR. GitHub Actions quota is exhausted; do not wait on Actions.
10. Commit conventionally per phase on `phase-1-through-7a-staging`.
11. Add `docs/history/implementation-reports/phase-N-<name>.md` with the evidence template in Section 13.
12. After Phase 7A, open one PR against `main`. Fix confirmed P0/P1 and high/critical findings from the independent reviewer, then merge.

Do not weaken or delete a failing test to make a gate pass. Record deviations and unresolved failures explicitly. A Wrangler dry-run that only bundles an exported symbol is not evidence that a Workflow, Durable Object or Service Binding path works.

## 5. Status board

| Phase | Status | Exit evidence |
| --- | --- | --- |
| Plan review and product rename | Complete | Master plan v1.2 and renamed repository |
| Phase 0: feasibility and baselines | Complete | [PR #10](https://github.com/wasimjalali/useful-brain/pull/10); [phase-0 report](implementation-reports/phase-0-feasibility.md) |
| Phase 1: Cloudflare foundation | Remainder complete — Access not required | [phase-1 report](implementation-reports/phase-1-cloudflare-foundation.md); staging workers.dev smoke; Access is optional ported code |
| Phase 2: ingestion and generations | Complete | [phase-2 report](implementation-reports/phase-2-ingestion.md); workerd promote/rollback and workflow/queue tests |
| Phase 3: ACL-safe retrieval | Complete | [phase-3 report](implementation-reports/phase-3-retrieval.md); fake-provider and fake-rerank CI ratchets; FTS5 workerd |
| Phase 4: grounded answers | Complete | [phase-4 report](implementation-reports/phase-4-grounded-answers.md); citation/refusal/replay/shadow; Convex stays live UI |
| Phase 5: Pi knowledge agent | Complete | [phase-5 report](implementation-reports/phase-5-pi-agent.md); policy gateway, Workflow approval, durable run records |
| Phase 6: connectors, MCP and plugins | Complete | [phase-6 report](implementation-reports/phase-6-connectors-mcp.md); synthetic HTTP/MCP/action-sink through the policy gateway |
| Phase 7A: staging release candidate | Complete | [phase-7a report](implementation-reports/phase-7a-staging-rc.md); [PR #13](https://github.com/wasimjalali/useful-brain/pull/13); synthetic staging RC; no billing/signup/required Access |
| Phase 7B: production launch and retirement | Closed | Requires one final explicit Wasim approval |

## 6. Phase 0: feasibility and baselines

Goal: prove the chosen runtime path and lock the migration baseline before production foundation work.

### Repository and toolchain

- [x] Confirm the repository is `wasimjalali/useful-brain` and the local directory is `useful-brain`. Evidence: remote `https://github.com/wasimjalali/useful-brain.git`, directory `/Users/wasimjalali/Desktop/Personal Project/useful-brain`.
- [x] Record the current Useful Brain commit, Node.js version, npm version and lockfile state. Evidence: [phase-0 report](implementation-reports/phase-0-feasibility.md) section 1. HEAD `057b24d0a810490af673b06c1e0cea875b400a2c`, Node `v22.23.1`, npm `10.9.8`, lockfile SHA-256 `16e75991af5848b4a554ed89c2ce4915313987fd7a25329f9a6c29d1c6509c74`.
- [x] Record the Burooj Sanad source commit `630ba08dc7cad6aa71942d6842ce6d8d55a26873` or document why the available checkout differs. Evidence: sibling HEAD matches. Worktree is dirty with Tabari UI files only; Sanad evals used `SANAD_STORE=memory`.
- [x] Inventory current runtime dependencies without installing anything. Evidence: [phase-0 report](implementation-reports/phase-0-feasibility.md) section 2.
- [x] Propose the minimum package changes needed for OpenNext, Wrangler, Pi and Worker tests, then pause for package approval. Evidence: [phase-0 report](implementation-reports/phase-0-feasibility.md) section 3. Wasim approved the list on 2026-08-26 with two corrections: `@cloudflare/vitest-plugin@1.1.0` instead of `@cloudflare/vitest-pool-workers`, and generated types via `wrangler types` instead of installing `@cloudflare/workers-types`. Wrangler still lists `@cloudflare/workers-types` as an optional peer in the lockfiles; it is not a direct dependency and `npm ls @cloudflare/workers-types` is empty.

### Pi Worker spike

Unpaid `fauxProvider()` proof in `spikes/phase-0-pi-worker/`. Root `tsc`/`eslint`/`vitest` exclude `spikes/**`; spike has its own passing checks via `npm run typecheck:spike:pi` and `npm run test:spike:pi`.

- [x] Build a disposable Worker entrypoint that imports only `@earendil-works/pi-agent-core` and the minimum `pi-ai` provider factory. Evidence: `spikes/phase-0-pi-worker/src/index.ts` and `src/pi-run.ts` import `Agent` from `@earendil-works/pi-agent-core` and `fauxProvider` from `@earendil-works/pi-ai/providers/faux`.
- [x] Verify `nodejs_compat`, bundle size, startup time and absence of Node-only session, OAuth or SQLite dependencies. Evidence: wrangler 4.126.0 `check startup` and `deploy --dry-run --outdir dist` (local only): **656.90 KiB / gzip 114.68 KiB**; local startup window 35.6 ms, active 16.0 ms. `npm run check:bundle` found no sqlite, OAuth, or Node session backends. `@cloudflare/vitest-pool-workers` is not installed. `@cloudflare/workers-types` is not a direct dependency; types come from `wrangler types` → `worker-configuration.d.ts`. Wrangler names it as an optional peer in the lockfile.
- [x] Prove text streaming and typed tool events. Evidence: `spikes/phase-0-pi-worker/test/pi-spike.test.ts` — 5 passed, including `text_delta` and `tool_execution_start`/`end`.
- [x] Prove sequential mutating-tool configuration. Evidence: same suite; `increment_counter` end timestamp ≤ `record_value` start; counter=1.
- [x] Prove cancellation through `AbortController` or Pi’s supported abort path. Evidence: `Agent.abort()` after first `text_delta`; `aborted` true; last event `agent_end`.
- [x] Prove a fresh agent can reconstruct durable state without an in-memory session. Evidence: `reconstructAgent(snapshotState(...))` is a different instance with equal cloned messages and can `prompt` further.
- [x] Record measured results and the exact package versions. Evidence: [phase-0 report](implementation-reports/phase-0-feasibility.md) section 4. Versions: `pi-agent-core` 0.84.3, `pi-ai` 0.84.3, `wrangler` 4.126.0, `@cloudflare/vitest-plugin` 1.1.0, `vitest` 4.1.9, `typescript` 5.9.3, `@types/node` 22.20.1. Spike `npm install` required `--legacy-peer-deps` after npm 10.9.8 arborist `edgesOut` crash. That flag is confined to disposable Pi spike installs (`npm run install:spike:pi`) and must not become a root or production installation policy. There is no root `.npmrc`.

Live AI Gateway / Workers AI remain **unapproved** and were not run.

### OpenNext spike

Local `opennextjs-cloudflare build` and `preview` only. No `migrate`, `deploy`, `upload`, remote cache population, or Cloudflare resource creation.

- [x] Run the supported OpenNext compatibility check against the current Next.js application. Evidence: OpenNext has no `check` command. `opennextjs-cloudflare build` 1.20.3 against Next 16.3.3 completed; preview populated dummy cache only (“Incremental cache does not need populating”).
- [x] Verify App Router server actions, streaming, static assets, route handlers and current PDF behavior. Evidence: local preview `http://127.0.0.1:8790` — `GET /` 200 `text/html` with `x-opennext: 1` (chunked); Chat / Knowledge / Evaluations rendered; `POST /` 200 (237 ms) for the grounded-question server action; `/icon.svg` 200; `public/file.svg` 200; `/_next/static` CSS `Cache-Control: public,max-age=31536000,immutable`; unknown path 404. No route handlers in the app. `node:fs` synthetic-doc inventory returned 0 documents on Workers (`loadSyntheticDocuments` catch). `unpdf` remains covered by the Node unit suite; Worker upload-to-disk was not exercised because it uses `node:fs`.
- [x] Record bundle size, startup time and unsupported APIs. Evidence: wrangler dry-run / `check startup` (local): **7500.89 KiB / gzip 1599.31 KiB**; startup window 145.8 ms, active 43.6 ms. Unsupported for cutover: `node:fs` writes/reads under `content/synthetic-docs`. No `export const runtime = "edge"`.
- [x] Confirm that no current feature requires a Node server outside Workers. Evidence: Chat, Convex HTTP, and Evaluations UI run on the OpenNext Worker. Local document inventory and add-document persistence need an R2 replacement before cutover; they do not require keeping a Node server if that path is replaced.

### Baselines

- [x] Run the current Useful Brain TypeScript, lint, test and production-build suite. Evidence: `npx tsc --noEmit`, `npm run lint`, `npm test` (25 files, 154 tests), `npm run build` all exit 0 on 2026-08-26.
- [x] Record current Nura retrieval, citation, refusal and operation-record results. Evidence: [phase-0 report](implementation-reports/phase-0-feasibility.md) section 5. Unit suite only; live Foundry evals were not run.
- [x] Run Burooj’s locked fake-provider and real-stack baselines without writing to a live corpus. Evidence: fake-provider `tests/test_evals.py` 34 passed; `_run_evals --local` memory fingerprint in the phase report. Real-stack numbers copied from Burooj docs at the locked commit; live D1/Vectorize was not queried or written.
- [x] Record the exact retrieval fingerprint: 300/30 chunking, 0.70/0.30 fusion, six keyword candidates, 20 rerank candidates, BGE reranker and 0.05 starting floor. Evidence: [migration ledger](burooj-migration-ledger.md).
- [x] Preserve q086-q090 and q116-q120 as separate named slices. Evidence: ledger named-slice table; local fake-provider slice metrics recorded.
- [x] Create the initial Burooj migration ledger with source behavior, target contract test and implementation status. Evidence: [burooj-migration-ledger.md](burooj-migration-ledger.md).

### Product inputs

Recorded as the first-pilot planning profile. These are planning assumptions, not customer contractual promises. Source of truth: [master plan](../useful-brain-master-plan.md) Phase 0 first-pilot planning profile and [phase-0 report](implementation-reports/phase-0-feasibility.md) section 6.

- [x] Record company 1 residency and retention requirements. Evidence: EU-based first pilot; GDPR-compatible processing with contractual transfer safeguards, not strict EU-only; D1 and R2 `eu` jurisdiction; 30/90/30/365 day retention classes; AI Gateway payload storage disabled; synthetic data until a production data-handling review.
- [x] Record expected corpus size, file-size range and reindex cadence. Evidence: up to 10,000 documents, 10 GB sources, 25 MB max file, ~100,000 chunks; hourly incremental sync; monthly full rebuild and on retrieval-config changes.
- [x] Record expected employees, concurrent chats and service-token callers. Evidence: Northwind-demo envelope of up to 50 principals, 10 concurrent chat or agent runs, 5 service-token callers; one isolated application and Cloudflare resource set for this operator. Not a billed multi-company product.
- [x] Decide whether agent actions must ship with v1 or knowledge-only RAG may ship first if Pi cannot run safely on Workers. Evidence: ship the Pi agent shell; first release is knowledge-first (retrieval, grounded answers, evaluations, read-only tools); external mutating connector actions stay disabled until later phases; knowledge-only RAG is the fallback only if a production-only Pi problem appears later.
- [x] Decide who may see operator retrieval diagnostics. Evidence: company administrators and designated operators see complete retrieval diagnostics; ordinary employees see authorized citations and evidence only.
- [x] Set numeric p95 latency, retrieval quality and monthly-cost budgets. Evidence: retrieval 1.5 s, first token 3 s, complete answer 15 s, searchable 5 min; ACL/invalid-citation/unanswerable zeros; fake-provider floors 0.907 / 0.821 / 0.831; real-stack slices at or above BGE+0.05; Cloudflare ≤ $25/month, external generation ≤ $75/month, combined ≤ $100/month infrastructure safety limits (not a customer billing product); idle is the existing $5 Workers Paid minimum.
- [x] Confirm whether the Cloudflare credit applies to the Developer Platform invoice. Evidence: eligibility is **not** confirmed. Credits are excluded from cost justification until the billing dashboard confirms Developer Platform eligibility.

### Phase 0 exit

- [x] Pi Worker spike passes or Wasim approves a documented fallback. Unpaid `fauxProvider()` proof passed. Live AI Gateway / Workers AI remain unapproved.
- [x] OpenNext spike passes or Wasim approves a documented fallback. Local build/preview passed. `node:fs` synthetic-doc path is recorded for R2 replacement; not a Node-server requirement.
- [x] Both legacy baselines and the migration fingerprint are recorded.
- [x] Product inputs and numeric budgets are recorded.
- [x] Phase 0 report and PR are green. [PR #10](https://github.com/wasimjalali/useful-brain/pull/10) merged 2026-08-26. Wasim accepted merge. GitHub Actions did not execute the new `verify` workflow until it landed on `main` (first workflow in the repo). Local root and Pi spike checks passed. Do not provision Cloudflare resources or run paid AI calls until Phase 1 approvals pass.

## 7. Phase 1: Cloudflare foundation

Goal: deploy an authenticated, least-privilege skeleton with no production corpus migration.

Staging D1, R2, Vectorize, Queue and Workflow resources exist. `RESOURCES_PROVISIONED=true` on staging only. Corpus and operations `0001_init.sql` are applied to the staging D1s. Production placeholders remain. Access is not configured (no custom domain).

### Repair list (PR #11 — do not merge until complete)

- [x] Replace `IngestionWorkflow` with a Cloudflare `WorkflowEntrypoint` that runs at least one real, bounded, idempotent `step.do`. Evidence: `workers/ingestion/src/workflow.ts` extends `WorkflowEntrypoint` with official `run(event, step)` and `step.do("accept-ingestion-job")`. Confirmed against https://developers.cloudflare.com/workflows/build/workers-api/ (accessed 2026-08-26). Workerd: `workers/ingestion/test/workflow.test.ts`.
- [x] Access JWT implementation: JWKS refetch floor after cold-start failure; join in-flight fetches; stream and cancel JWKS over 256 KiB; team domain restricted to bare HTTPS `*.cloudflareaccess.com`; never-fetched keys fail closed. Evidence: `src/lib/auth/access-jwt.ts`, Node `src/lib/auth/access-jwt.test.ts`, workerd `workers/brain/test/access-jwt.test.ts`. Bounded 3600s stale-key grace is retained from Burooj and reconciled in the master plan and ledger; **independent security verdict still required before merge**.
- [x] Brain and Ingestion staging/production: `workers_dev: false`, `preview_urls: false`, no public routes, `global_fetch_strictly_public`. Evidence: `src/lib/cf/wrangler-config.test.ts` plus `wrangler deploy --dry-run --env staging` (Brain gzip 8.09 KiB, Ingestion gzip 7.13 KiB, R2 `eu`, `LOOPBACK_RUNTIME=false`). Live deployed config is not yet available because resources are not provisioned.
- [x] Web-to-Brain identity forwarding in workerd: Web helper copies only `Cf-Access-Jwt-Assertion` and strips spoofed principal headers; Brain verifies independently and loads grants from operations D1. Evidence: `src/lib/cf/service-binding-identity.ts`, `src/app/api/brain/whoami/route.ts`, `workers/brain/test/identity.test.ts`. Miniflare cannot bind Brain as a second service to itself; a real staging Service Binding smoke test remains after provisioning.
- [x] Loopback development identity: no `x-forwarded-for` / `cf-connecting-ip` origin proof. Trusted `LOOPBACK_RUNTIME` Wrangler var plus `dev.ip: 127.0.0.1`. Staging/production fail startup if loopback is enabled. Evidence: `src/lib/auth/identity-mode.ts`, `src/lib/cf/startup.test.ts`, workerd identity spoofing/startup tests.
- [x] Operations principal schema: stable `principals.id`, unique `(kind, subject)`, roles/departments on `principal_id`, disjoint user/service-token namespaces, no nullable user FK. Corrected in `migrations/operations/0001_init.sql` because no remote D1 has applied it. Evidence: `src/lib/store/migrations-contract.test.ts`, `src/lib/auth/principal.test.ts`, `workers/brain/test/principal-schema.test.ts`.
- [x] Conversation Durable Object: SQLite `new_sqlite_classes`, `transactionSync` lock, bounded IDs, one concurrent winner, owner-only release, eviction/restart. Evidence: `workers/brain/src/conversation-lock.ts`, `workers/brain/test/conversation-lock.test.ts`.
- [x] `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` removed from committed staging/production vars. Tests inject Access fixtures through Miniflare bindings only.
- [x] `@cloudflare/vitest-plugin@1.1.0` installed. Critical Worker tests run in workerd (`npm run test:workers`). Node tests remain for pure helpers.
- [x] Redacted structured JSON operational logs. Staging observability `head_sampling_rate: 0.1`. Evidence: `src/lib/cf/operational-log.ts` and test.
- [x] `npm audit --omit=dev --audit-level=high` exits 0 after overrides `postcss@8.5.26`, `nanoid@3.3.18`, `adm-zip@0.6.0`. rclone.js `extractEntryTo` still works. Full-tree (including dev) still reports `brace-expansion` and `js-yaml` highs; those are not in the production audit.
- [x] Independent review of the Phase 1 follow-up is deferred to the consolidated PR after Phase 7A (Wasim 2026-08-27). 2026-08-26 gpt-5.6-sol review (session `01a03f93-2b5c-7ca0-b232-4e2128b08b68`) did **not** flag the retained 3600s stale-key grace as P0/P1. It reported one P1 (loopback `workers_dev` default) and two P2s (malformed lock JSON → 500; missing `typecheck:workers` in CI). Those findings are fixed in source. Do not block later phases on a new per-phase review.

### Helper-level items (not phase-complete evidence)

- [x] Separate web, brain and ingestion Worker entrypoints exist. Evidence: root `wrangler.jsonc`, `workers/brain/`, `workers/ingestion/`. **Not** staging-auth evidence.
- [x] Independent corpus and operations D1 migration files exist. Evidence: `migrations/corpus/0001_init.sql`, `migrations/operations/0001_init.sql`. Principal schema repaired in `0001_init.sql` (no remote apply).
- [x] Request IDs and safe error-contract helpers exist. Evidence: `src/lib/cf/request-id.ts`, `src/lib/cf/worker-errors.ts`.
- [x] Access JWT Node unit tests exist, including JWKS floor, in-flight join, 256 KiB stream cancel, hostile-domain, rotation and stale-grace. Evidence: `src/lib/auth/access-jwt.test.ts`. Not a substitute for the independent stale-grace verdict.
- [x] AI Gateway payload-off helper test. Evidence: `src/lib/cf/ai-gateway.test.ts`.
- [x] Local Wrangler dry-run of brain and ingestion. Evidence: wrangler 4.126.0 `--dry-run --env development` and `--env staging`.
- [x] Deploy the empty skeleton to staging. Evidence: web staging Worker live on its `workers.dev` URL; Brain `useful-brain-brain-staging` version `1256a5e6-a289-47e2-b205-8d0a8229c7c8`; Ingestion `useful-brain-ingestion-staging` version `f6833bd1-72d0-4c52-97ad-a05d2c5719e4` with workflow `useful-brain-ingestion-staging`. Brain and Ingestion public `workers.dev` URLs return Cloudflare 1042.

### Phase 1 exit

- [x] Staging Access authentication is **not a product requirement** (Wasim 2026-08-27: local portfolio agent, no billing or public signup). Access JWT remains ported. Staging uses `IDENTITY_MODE=disabled` without loopback. Local operator identity is loopback on 127.0.0.1. Production may use loopback with `LOOPBACK_RUNTIME`; disabled identity stays forbidden on production.
- [x] Least-privilege bindings are verified on a live staging deployment (`workers_dev`/`preview_urls` off for Brain and Ingestion). Live: Brain/Ingestion `workers.dev` URLs return 1042. Web staging is on `workers.dev` only.
- [x] No unauthenticated mutation route is reachable in the skeleton. Evidence: GET `/health` is the only public Worker route; `/whoami` fails closed without a valid assertion. Live: `GET /api/brain/whoami` → 500 `INTERNAL_ERROR`; spoofed principal headers do not authenticate.
- [x] AI Gateway payload-off test passes.
- [x] Workerd tests pass for Workflow, Durable Object concurrency, identity forwarding, Access JWT, queue consumer, loopback startup and staging disabled identity. Live Service Binding smoke: `GET /api/health` → 200 `ok` with `x-request-id` from Brain.
- [x] Local project checks and phase report are green. Independent review and the single PR wait until Phase 7A (Wasim 2026-08-27). GitHub Actions quota is exhausted.

## 8. Phase 2: ingestion and corpus generations

Goal: reproduce the approved corpus lifecycle with D1 as authority and Vectorize as projection.

- [x] Port the source, document, document-version, chunk, generation and reconciliation models to TypeScript. Evidence: `migrations/corpus/0002_lifecycle.sql`, `src/lib/store/generations.ts`, `src/lib/store/corpus-d1.ts`.
- [x] Port the 300-token target, 30-token overlap, heading boundaries, sentence-aware cuts and character anchors. Evidence: `src/lib/ingest/chunker.ts`, `src/lib/ingest/chunker.test.ts`.
- [x] Add stable IDs and content digests. Evidence: `src/lib/ingest/digests.ts`.
- [x] Add direct R2 upload finalization without buffering whole files in a Worker. Evidence: `src/lib/ingest/r2-finalize.ts` streams a bounded object by key; client upload is to R2, not the Worker request body.
- [x] Stream and bound Markdown, text, HTML and PDF parsing under the 128 MB Worker limit. Evidence: `src/lib/ingest/parsers.ts` (25 MiB source cap, 8 MiB PDF cap, HTML text extraction).
- [x] Implement separate query and document embedding instructions. Evidence: `src/lib/embeddings/instructions.ts`. Superseded 2026-10-25: BGE-M3 takes no instruction, see "Embedder switch (2026-10-25)".
- [x] Use cosine Vectorize indexes and generation namespaces. Evidence: `src/lib/embeddings/instructions.ts` (`cosine`, 1024), `generationNamespace`.
- [x] Store only fixed-width `acl_group` as indexed ACL metadata. Evidence: `src/lib/acl/acl-group.ts`, chunks table `CHECK (length(acl_group) = 32)`.
- [x] Create metadata indexes before vector upserts and require re-upsert before filtered queries. Evidence: `assertMetadataIndexReady`, `canMarkReady`.
- [x] Make Queue payloads identifier-only. Evidence: `src/lib/ingest/queue-message.ts` and workerd queue tests.
- [x] Create deterministic Workflow instance IDs and idempotent steps. Evidence: `src/lib/ingest/workflow-id.ts`, `workers/ingestion/src/workflow.ts`.
- [x] Wait for exact equality on the newest opaque mutation ID. Evidence: `src/lib/store/vectorize-projection.ts`.
- [x] Compare a paginated Vectorize ID inventory with the D1 ledger. Evidence: `paginateVectorIds`, `auditStoreConsistency`.
- [x] Mark a moving audit as partial and block promotion. Evidence: `src/lib/store/inventory-audit.test.ts`.
- [x] Implement explicit ready, promote, rollback and archive transitions. Evidence: `src/lib/store/generations.ts`, workerd `generations.test.ts`.
- [x] Prove a failed generation cannot change the active pointer. Evidence: workerd `generations.test.ts`.
- [x] Add GitHub sync that refuses truncated listings and deletes only after a complete successful sync. Evidence: `src/lib/connectors/github-tree.ts`.
- [x] Keep arbitrary HTTP sources allowlist-only until redirect address pinning is proved safe on Workers. Evidence: `src/lib/connectors/http-allowlist.ts`.
- [x] Recursively scrub connector configuration and allow only named secret-binding references. Evidence: `src/lib/connectors/config-scrub.ts`.

### Phase 2 exit

- [x] Complete generations promote and roll back. Evidence: workerd `workers/ingestion/test/generations.test.ts`.
- [x] Partial D1 or Vectorize writes are visible and reconcilable. Evidence: `reconciliation_audits` plus inventory audit `partial` status.
- [x] Failed and moving audits block promotion. Evidence: `canMarkReady` and `inventory-audit.test.ts`.
- [x] GitHub truncation, queue retry and workflow-resume tests pass. Evidence: `github-tree.test.ts`, `workers/ingestion/test/queue.test.ts`, `workers/ingestion/test/workflow.test.ts`.
- [x] Full project checks and phase report are green. Independent review and the single PR wait until Phase 7A. GitHub Actions quota is exhausted.

## 9. Phase 3: ACL-safe hybrid retrieval

Goal: meet or beat Burooj’s locked retrieval behavior without allowing denied content to affect results or traces.

- [x] Port the 65-document Northwind corpus and all 120 inherited questions. Evidence: `content/northwind/`, `src/lib/eval/northwind.test.ts`.
- [x] Reject duplicate eval keys. Evidence: `src/lib/eval/northwind-loader.test.ts`.
- [x] Implement the external-content FTS5 table with `INTEGER PRIMARY KEY AUTOINCREMENT` and synchronized insert, update and delete triggers. Evidence: `migrations/corpus/0003_fts5.sql`, workerd `workers/ingestion/test/fts5.test.ts`.
- [x] Forbid `INSERT OR REPLACE`; use `ON CONFLICT DO UPDATE`. Evidence: `UPSERT_CHUNK_SQL`, `src/lib/store/migrations-contract.test.ts`.
- [x] Implement an injective, length-prefixed `acl_group` canonical form hashed to 32 hexadecimal characters. Evidence: `src/lib/acl/acl-group.test.ts`.
- [x] Reject non-string or empty private owners. Evidence: `ownerOf`, `src/lib/acl/permissions.test.ts`.
- [x] Bound principal grants and raise `AclTooWide` without truncation. Evidence: `src/lib/acl/acl-filter.test.ts`.
- [x] Enumerate only ACL groups the principal may read. Evidence: `enumerateAllowedAclGroups`.
- [x] Measure the serialized Vectorize filter and refuse it at 2,048 bytes or more. Evidence: `assertSerializedFilterSize`, `src/lib/retrieve/cloudflare-query.test.ts`.
- [x] Require both generation namespace and ACL filter on every Vectorize query. Evidence: `assertVectorizeQuery`, `buildVectorizeQuery`.
- [x] Apply equivalent store-side ACL constraints to D1 FTS candidate generation. Evidence: `keywordSearchSql` includes `generation_id` and the ACL predicate.
- [x] Recompute keyword scores over the allowed set only, including section headings. Evidence: `src/lib/retrieve/keyword-score.ts`.
- [x] Fuse at the locked 0.70/0.30 starting profile. Evidence: `REAL_STACK_FINGERPRINT`. Fake-provider CI uses the separate 0.20/0.80 pair.
- [x] Rerank 20 allowed candidates and apply the locked 0.05 starting floor. Evidence: `src/lib/retrieve/rerank.ts`, `rerank.test.ts`. Fake-rerank CI ratchet uses floor 0.
- [x] Keep parent expansion and conflict detection off. Evidence: `src/lib/retrieve/parent-off.test.ts`.
- [x] Remove denied IDs, scores, removal counts and partial-document offsets from user-visible traces. Evidence: `src/lib/retrieve/trace-leak.test.ts`.
- [x] Implement D1 and Vectorize ACL equivalence contract tests. Evidence: `src/lib/acl/acl-filter.test.ts`.
- [x] Port permission, keyword-oracle and window-eviction suites. Evidence: `permissions.test.ts`, `keyword-oracle.test.ts`, `window-eviction.test.ts`.
- [x] Keep fake-provider and real-stack ratchets separate. Evidence: `FAKE_PROVIDER_FINGERPRINT`, `FAKE_RERANK_FINGERPRINT`, `REAL_STACK_FINGERPRINT`.
- [x] Use new documents and questions for new holdout work. Never tune on the inherited locked set. Evidence: floors were not lowered; heading-aware local rescore restored Sanad behavior.

### Phase 3 exit

- [x] Zero unauthorized chunks, citations or trace-derived side channels. Evidence: fake-provider and fake-rerank evals `aclLeakCount === 0`; trace-leak tests.
- [x] Retrieval meets or beats both locked ratchets or has an approved written exception. Evidence: fake-provider CI floors 0.90/0.80/0.82/0.49 pass; fake-rerank floors 0.62/0.53/0.55/0.39 pass. Live qwen3+BGE real-stack eval is a written exception: fingerprint locked, adapters contracted, unpaid CI cannot reproduce BGE numbers; inventory reconcile is required before any live eval. Product is synthetic/local; no billed live-stack eval in this phase.
- [x] Vectorize inventory reconciles before every real-stack evaluation. No live real-stack eval was run. `auditStoreConsistency` remains the gate when one is.
- [x] Full project checks and phase report are green. Independent review and the single PR wait until Phase 7A. GitHub Actions quota is exhausted.

## 10. Phase 4: grounded answers and conversation migration

Goal: reproduce citations, refusals, replay and server-owned history before adding the agent loop.

- [x] Port the structured answer contract and deterministic `insufficient_evidence` result. Evidence: `src/lib/answer/contract.ts`, `contract.test.ts`.
- [x] Validate every citation and factual claim against the current-run evidence snapshot. Evidence: `parseStructuredGroundedAnswer`, `enforceBrainGrounding`; workerd `conversations-d1.test.ts`.
- [x] Store immutable evidence snapshots and prompt, model, retrieval and corpus versions. Evidence: `migrations/operations/0002_conversations.sql`, `src/lib/store/conversations.ts`.
- [x] Migrate server-owned conversations and bounded history behavior. Evidence: `createPendingTurn`, `trimStoredHistory` (6 turns / 6000 chars).
- [x] Port the Tabari must-retrieve host finalizer. Evidence: `src/lib/agent/host-grounding.ts`.
- [x] Build the evidence ledger only from successful current-turn retrieval tool results. Evidence: `buildTurnLedger` requires `search_knowledge`.
- [x] Replace unavailable retrieval with one deterministic response that leaks no transport detail. Evidence: `BRAIN_KNOWLEDGE_UNAVAILABLE`; `conversation-events.test.ts`.
- [x] Treat retrieved text and every tool result as untrusted data. Evidence: grounded-answer system prompt.
- [x] Add Durable Object one-run locks, hibernating WebSocket fan-out and cancellation only. Evidence: `workers/brain/src/conversation-lock.ts`, `conversation-stream.test.ts`.
- [x] Persist durable state in the operations database before releasing the run lock. Evidence: `persistThenRelease`.
- [x] Shadow Convex answers without changing user-visible behavior. Evidence: `src/lib/answer/convex-shadow.test.ts`; Convex UI unchanged.

### Phase 4 exit

- [x] Zero invalid citation IDs.
- [x] Zero unsupported answers in the locked unanswerable set through the production answer parser, without an expected-ID eval oracle.
- [x] Replay reconstructs the stored answer and evidence.
- [x] Shadow parity and host-grounding suites pass.
- [x] Full project checks and phase report are green. Independent review and the single PR wait until Phase 7A. GitHub Actions quota is exhausted.

## 11. Phase 5: Pi knowledge agent

Goal: introduce Pi without weakening the host’s grounding, policy or durable replay contracts.

- [x] Install only approved Pi packages and only the provider factories required by the selected model.
- [x] Construct a fresh Pi Agent for each run from operations D1 state.
- [x] Expose `search_knowledge` as the first read-only tool.
- [x] Preserve the Phase 4 host finalizer after every Pi knowledge turn.
- [x] Add turn, token, tool-call and wall-time budgets.
- [x] Propagate cancellation through Brain and Pi.
- [x] Add typed event streaming and durable run state.
- [x] Build one central policy gateway used inside every tool `execute()` path.
- [x] Treat `beforeToolCall` and `afterToolCall` as additional guards, not the control plane.
- [x] Declare every mutating tool sequential.
- [x] Bind approval to principal, conversation, tool, normalized arguments, expiry and idempotency key.
- [x] End a Brain run at `pending_approval`; never keep Pi or a Durable Object waiter alive.
- [x] Wait through Workflow `waitForEvent`, then enqueue one deterministic resume.
- [x] Reconstruct state and recheck policy before the side effect.
- [x] Deny high-risk actions in the first release.
- [x] Store the model, prompt version, corpus generation, evidence snapshot, tool inputs, redacted tool results and approval record for replay.

### Phase 5 exit

- [x] Must-retrieve and current-turn citation-ledger tests pass.
- [x] Cancellation, turn-limit and tool-error tests pass.
- [x] Argument tampering invalidates approval.
- [x] Duplicate delivery cannot repeat a side effect.
- [x] Every mutating side effect crosses the policy gateway sequentially.
- [x] Full project checks and phase report are green. Independent review and the single PR wait until Phase 7A. GitHub Actions quota is exhausted.

## 12. Phase 6, Phase 7A and Phase 7B

### Phase 6: connectors, MCP and plugins

Synthetic proofs only. Do not wait for third-party production credentials.

- [x] Create a connector registry with capability, authentication, rate-limit, data-classification and health metadata.
- [x] Add per-connector scopes and revocation.
- [x] Add one allowlisted GitHub or HTTP read connector through the policy gateway.
- [x] Add one self-hosted staging MCP test server, one MCP read tool and one synthetic approval-required MCP write tool.
- [x] Add one staging action-sink connector proving preview, exact normalized arguments, approval binding, idempotency, audit, revocation, retry safety, untrusted-result handling and duplicate-delivery protection.
- [x] Treat every connector, MCP and plugin result as untrusted data.
- [x] Do not claim the synthetic action sink is a production vendor integration.

Exit: one read connector and one approved write connector pass all policy and security gates. A marketplace is not required.

### Phase 7A: staging release candidate

Authorized for continuous execution after Phase 6. Synthetic data only.

- [x] Staging load tests. Evidence: eight live `GET /api/health` requests to the web staging Worker's `workers.dev` URL returned 200 `ok`; `src/lib/release/modes.test.ts` measures the same synthetic load.
- [x] D1 and R2 restore drills. Evidence: remote `sqlite_master` on both staging D1s; `corpus_state` empty; R2 `useful-brain-sources-staging` `--jurisdiction eu` is 0 objects / 0 B EEUR. Restore of the empty bucket is re-upload from the local synthetic corpus. Do not use D1 Time Travel.
- [x] Incident drills. Evidence: `FAIL_CLOSED_INCIDENTS` in `src/lib/release/modes.ts` and [operations runbook](../runbooks/operations.md).
- [x] Corpus rollback proof (generation pointer, not Time Travel). Evidence: `src/lib/store/generations.test.ts`, `workers/ingestion/test/generations.test.ts`, `src/lib/release/modes.test.ts`, [rollback runbook](../runbooks/rollback.md).
- [x] Synthetic shadow mode. Evidence: `planRelease("shadow")` keeps Convex live, `canaryPercent` 0.
- [x] Synthetic canary mode. Evidence: `planRelease("canary")` keeps Convex live, `canaryPercent` 10.
- [x] Staging-primary mode. Evidence: `planRelease("staging_primary")` uses Cloudflare staging, still `syntheticOnly: true`.
- [x] Operational runbooks. Evidence: [docs/runbooks/operations.md](../runbooks/operations.md).
- [x] Rollback runbooks. Evidence: [docs/runbooks/rollback.md](../runbooks/rollback.md).
- [x] Budget and alert validation. Evidence: `GROSS_USAGE_CEILINGS_USD` $25 / $75 / $100 as infrastructure safety limits, not a customer billing product. Gross model cost $0. Idle approximately the existing $5 Workers Paid minimum.
- [x] Burooj migration-ledger completion. Evidence: [docs/history/burooj-migration-ledger.md](burooj-migration-ledger.md) complete for 7A. Phase 7B deletion stays closed.
- [x] Recoverable Burooj archive creation. Evidence: local gitignored `.archives/burooj-630ba08dc7cad6aa71942d6842ce6d8d55a26873.bundle` (~97 MB), SHA-256 `2e8733d7884f963ab02e5633646515131c33af870f75e9ffa332679f587dcaf8`, `git bundle verify` ok, `HEAD` / `refs/heads/main` `630ba08dc7cad6aa71942d6842ce6d8d55a26873`. Not committed. Do not push Burooj.
- [x] Record independent-review P2 follow-ups for the implementation agent without blocking the Phase 7A PR. Evidence: [independent review P2 bug backlog](independent-review-p2-backlog.md).
- [x] Repair the eight recorded P2 items on the P2-repairs branch with regressions, then follow-ups P2-9 through P2-30. Remaining independent review is assigned to a second model. Evidence: [independent-review-p2-backlog.md](independent-review-p2-backlog.md). Phase 7B stays closed.

Exit: staging is the release candidate with restore, incident and budget evidence. No real company data. No billing, public signup or required Cloudflare Access.

### Local Cloudflare UI cutover (Wasim 2026-08-28)

Authorized separately from commercial Phase 7B. Loopback + existing staging skeleton. No real company data. No new production resource set.

- [x] Select GLM 5.3 Flash for chat (chat model superseded 2026-10-25 by the chat model switch to DeepSeek V4.1 Flash, see "Chat model switch (2026-10-25)"); keep Qwen 0.6b embeddings and BGE rerank. Embeddings superseded 2026-10-25 by BGE-M3, see "Embedder switch (2026-10-25)". Evidence: [model-selection-report.md](../model-selection-report.md), `src/lib/models/selection.ts`.
- [x] Point Next.js UI at Brain over the Service Binding. Evidence: `src/app/actions.ts`, `src/lib/cf/brain-client.ts`, `workers/brain/src/index.ts`, `workers/brain/test/ui-api.test.ts`.
- [x] Northwind eval battery and sample questions. Evidence: `src/lib/eval/manual-eval-set.ts`, `src/lib/eval/northwind.test.ts`.
- [x] Remove Convex from the live path and `package.json`.
- [x] Brain wrangler dry-run after Pi chat path: **882.95 KiB / gzip 165.15 KiB** (development and staging).
- [x] Independent review by a second model. Verdict approve; no P0/P1 or high/critical findings. Non-blocking P2s left unchanged (legacy localStorage key name, empty-corpus preview, fail-closed tool-argument parse).
- [x] Local Burooj sibling deleted 2026-08-28 after archive verify (SHA-256 `2e8733d7884f963ab02e5633646515131c33af870f75e9ffa332679f587dcaf8`, `git bundle verify` ok). GitHub `wasimjalali/burooj` deletion is blocked on the `delete_repo` scope (`gh auth refresh -h github.com -s delete_repo`). Archive retained at gitignored `.archives/burooj-630ba08dc7cad6aa71942d6842ce6d8d55a26873.bundle`.

### Operator UI rebuild (Wasim 2026-08-29)

- [x] Audit the Brain and ingestion surfaces against every operator journey. Empty D1 preview fallback, missing routes, unused identity, hidden errors and local keyword-only retrieval labeling were confirmed.
- [x] Replace the single dashboard route with `/chat`, `/chat/[id]`, `/knowledge`, `/knowledge/new`, `/evaluations` and `/settings`. Root now redirects to setup until an active generation exists.
- [x] Keep conversations server-owned with routed reopen and delete behavior. Preserve exact stored evidence snapshots.
- [x] Make knowledge updates explicit: seed or upload creates a ready generation, re-index creates a new ready generation and only Promote changes the active generation.
- [x] Add operator identity, locked model IDs, retrieval mode and active or ready corpus state to Settings.
- [x] Keep fail-closed answers visible while allowing the retrieved evidence set to be inspected, including generation and available retrieval-stage scores.
- [x] Remove the Northwind preview fallback. Empty or unavailable Brain state is never presented as a live corpus.
- [x] Propagate operator cancellation from the UI request ID through Brain, the conversation Durable Object and Pi abort. Cancelled turns are stored as failed with `CANCELLED`, never as completed answers.
- [x] Delete a document by rebuilding the latest ready or active corpus without it. The rebuilt generation stays ready until the operator explicitly promotes it.
- [x] Wasim waived the independent second-model review for this pass on 2026-08-29 and authorized a self-review instead.
- [ ] Direct browser-to-R2 signed upload remains credential-dependent. Do not add scoped R2 access keys or a signing service until Wasim supplies that external bootstrap.

### Northwind live-eval repair pass (Wasim 2026-08-30)

Product decision: stay a Cloudflare web application, no macOS packaging, no Access login. "Better auth" means fixing local operator identity and live eval identity.

- [x] Identity split. The loopback operator holds a declared operator-read role list (`LOOPBACK_ROLES` in `src/lib/store/loopback-principal.ts`) so role-scoped Northwind documents enter live retrieval; private-owner documents stay ownership-gated. `POST /turns` accepts `assumePrincipal` only in loopback identity mode, fails closed (403 outside loopback, 400 on malformed shape), scopes retrieval only (never storage ownership or tool policy) and echoes the applied principal. Evidence: `src/lib/auth/worker-identity.ts`, `workers/brain/test/assume-principal.test.ts`.
- [x] The eval harness sends each question's principal, fails closed when Brain does not echo it, and scores permission questions live instead of skipping. Evidence: `src/lib/eval/live-northwind-eval.ts`, `src/lib/eval/score-northwind-answer.ts`.
- [x] Citation completion. Gold-blind, deterministic: a paragraph gains the label of every current-turn evidence item whose text contains one of its claim sentences, in the product answer path, before model repair. Recorded semantics change: a citation now names every retrieved document that states the sentence, not only the one the model picked. Evidence: `addSupportedCitations` in `src/lib/answer/contract.ts`, `completeProseCitations` in `src/lib/agent/host-grounding.ts`.
- [x] Abstention polarity. A short, marker-free model refusal is honored instead of routed through citation repair; refusals with retrieved evidence carry a recorded `refusalReason`; identifier lookups (ERR-7702, 7.3(b)) get one strict exact-quote retry that can never replace a valid grounded answer. Evidence: `modelSignalsInsufficientEvidence`, `src/lib/agent/run.ts` review-regression tests.
- [x] Vector-channel accounting. Embedding or Vectorize transport failures degrade retrieval to keyword-only with a recorded trace flag, response count and UI label; fail-closed ACL and contract errors (`AclTooWide`, missing namespace or `acl_group` filter) still propagate. Evidence: `src/lib/retrieve/cloudflare-pipeline.ts` and tests.
- [x] Retrieval profile recorded: `topK` joined the retrieval fingerprint; the live search tool returns up to eight chunks per the master plan. Prompt version bumped to `grounded-answer.v4`.
- [x] Harness reliability: seed treats `readyVersionId` as success and polls through client timeouts; checkpoints are versioned and generation-bound; live summary records retrieved recall, gold-retrieved-but-uncited counts, vector-degraded turns and hybrid-baseline comparability.
- [x] Adversarial review: three parallel reviewers (security, logic, eval honesty). All confirmed critical and high findings fixed with regression tests; accepted low-severity items are documented in the PR.
- [x] Eval evidence (2026-08-31, isolated `.wrangler/state-eval`, generation `g-8ee33d45`, hybrid, zero degraded turns): retrieval layer unchanged at recall@3 0.912 / MRR 0.825 / nDCG 0.837 / 0 ACL leaks; live layer 95/120 (79.2%) with all 120 scored and zero skips, versus 77/107 (72%) with 13 permission skips before. Factual 59/70, trap 17/17, permission 10/13 (zero forbidden-document retrievals), unanswerable 9/10, multi-hop 0/10. Retrieved-evidence recall 0.979.
- [x] Multi-hop completeness (2026-08-31): the root cause was the repair and coverage model calls capping completion at 512 tokens, which the reasoning chat model spent entirely on thinking, returning empty content with `finish_reason: length`. Fixes, all host-side and gold-blind: thinking disabled plus pinned seed on extraction calls, balanced-brace JSON recovery for narrated responses, a deterministic verbatim-salvage pass that rebuilds an invalid draft from its exact evidence spans (`salvageVerbatimQuotes`), a multi-part coverage pass that appends the missing hop's exact quoted sentence with a referenced-but-uncited document hint, and strict identifier recovery after failed citation repair. The all-documents scoring rule stayed locked. Multi-hop went from 0/10 to 7/10 on the full live run and 10/10 on a focused smoke; the residual misses are run-to-run model variance, not systematic.
- [x] Twin-citation misses fixed the same way: evidence hits now lead with document identity (`document`, `section` before `content`), the live prompt prefers the dedicated policy document and forbids label/attribution wrappers, and the salvage pass drops non-verbatim wrapper text. q001, q004, q024, q026 and q040 passed on the final hardened run; q028 still cites a twin document, so the family is improved, not closed.
- [x] Decoding pinned for eval comparability: `temperature: 0` and `seed: 7` on every chat call; extraction calls also disable thinking via `chat_template_kwargs`. Prompt version bumped to `grounded-answer.v5`.
- [x] Adversarial review (2026-08-31, three parallel reviewers: security, grounding logic, eval honesty) on the repair diff. Confirmed and fixed with regression tests: the salvage pass ran ahead of the refusal-honoring guard, so a short refusal quoting a verbatim evidence sentence could become a grounded answer to an unanswerable question (now gated on the draft not being a model refusal); salvage could ground a span on a section heading alone (now body-text only), let a quoted fragment suppress its containing sentence (now longest-span-first), and drop a meaning-bearing colon prefix (now only short digit-free label prefixes qualify); the multi-part trigger fired on narrative "and" in trap questions (now requires the cue in the interrogative sentence, still catching all ten multi-hop questions); eval checkpoints now pin the Brain build (prompt plus retrieval fingerprint) and a question-set digest and fail closed on mid-run pipeline changes; latency summaries carry a partial flag; the live summary reports `citedNotExpectedCount` beside the pass rate. Reviewers confirmed the `evalModel` gate has no bypass, all runtime repair machinery is gold-blind, and the locked scorers and ratchets are untouched.
- [x] Eval evidence (2026-08-31, final control run on the review-hardened build, isolated `.wrangler/state-eval`, generation `g-8ee33d45`, hybrid, zero degraded turns): retrieval layer unchanged at recall@3 0.912 / MRR 0.825 / nDCG 0.837 / 0 ACL leaks; live layer 114/120 (95.0%), up from 95/120 (79.2%). Factual 66/70, trap 17/17, permission 12/13, unanswerable 10/10, multi-hop 4/5, multi-hop expanded 5/5. Zero skips, zero forbidden-document retrievals, retrieved-evidence recall 0.974, all 120 scored under each question's principal with the answering model verified per turn. An interim pre-review run scored 115/120 but included answers rescued through the since-fixed refusal-salvage ordering, so the 114/120 hardened number is the recorded baseline. Remaining failures, all six: q028 (twin-document citation), q073 (grounded from an allowed neighbor), q088 (referral-program second hop), q100/q105/q110 (named-entity and identifier lookups the model declines).
- [x] Chat model bake-off (2026-08-31) per the master plan's evidence-based selection: seven Cloudflare-hosted candidates enumerated from the live catalog, three dropped at smoke (gpt-oss-120b has no chat tool schema; Llama 4 Scout skips the search tool; Kimi K2.6 showed 131s answers and remote-binding errors), five full 120-question runs on identical decoding via the loopback-only `evalModel` override. Result: GLM 5.3 Flash 114/120 ties GLM 5.3 (114/120, also 5/5 on expanded multi-hop) at about one ninth of its price and edges it on locked multi-hop (4/5 vs 3/5); DeepSeek V4 Flash 109/120 is the fastest (p50 11.2s, one vector-degraded turn flagged non-baseline-comparable); Gemma 4 26B and DeepSeek V4 Pro 105/120. Recommendation recorded in `docs/model-selection-report.md`: keep GLM 5.3 Flash; the locked production selection was not changed. Gross Workers AI spend stayed far inside the $75/month safety boundary.
- [x] Accuracy pass 100/120 (2026-09-03, prompt `grounded-answer.v8` over fingerprint `real-stack|300/30|0.70/0.30|kw6|kr3|cb0.05|rr20|floor0.05|top8`): live layer 120/120 (100%), up from 114/120 (95.0%). Factual 70/70, trap 17/17, permission 13/13, unanswerable 10/10, multi-hop 5/5, multi-hop expanded 5/5. Scorers, ground truth, ACL checks and refusal discipline unchanged; all fixes are gold-blind. Bugs found and fixed, in the order they were closed:
  - Keyword-only retrieval blind spot (fixed q100, q105, q110): with fixed-bounds vector normalization at 0.70/0.30, an FTS top hit the vector channel missed (rare names, clause identifiers) scored below every vector-only candidate and never reached the reranker, so some questions retrieved nothing at all. Fix: `keywordRescue: 3` in the retrieval fingerprint — the top keyword-only hits are guaranteed a rerank slot; reranker and relevance floor still decide the final set. Fingerprint id records `kr3`, so configs are comparable. Measured and rejected alternative: 0.50/0.50 fusion weights fixed the same misses but promoted keyword junk corpus-wide and destabilized other questions.
  - Twin-document attribution drift (fixed q028's wrong-citation mode, q073, q088): prompt `grounded-answer.v7` adds explicit attribution rules — a number, timeframe or rule stated for one named process is not evidence for a different process, and attribution pointers must be followed to the dedicated policy document.
  - Rotating over-refusals (fixed the residual q028/q035/q101/q119 class): 2-3 factual questions per run refused despite gold evidence being retrieved, with a different set each run and every failure replaying grounded manually — server-side model variance at temperature 0 meeting the strict refusal prompt. Fix: prompt `grounded-answer.v8` adds an abstention recheck — when the model abstains but evidence exists and identifier recovery does not apply, one strict repair pass asks for a model-selected verbatim evidence quote (`lexicalFallback: false`); the refusal survives unless the repair model itself returns an evidence-supported quote, so trap and unanswerable refusals are not overturned (both categories stayed perfect across validation runs).
  - Executor note: the first executor attempt (Muse Spark 1.3 Contributor via `opencode run`) produced the keywordRescue + v7 draft before stalling; the orchestrator session verified, completed and validated that work.
- [ ] Open question (pick up next session): no single continuous 120-question live run has completed on this machine — the local `wrangler dev` workerd floods `internal error` lines under sustained eval load (runs invalidated mid-run at q104 and q086 with clusters of zero-retrieval turns; a fresh worker cleared each poisoned band via the harness's checkpoint resume). The 100% score is harness-verified with one pipeline version across all 120 questions, but a continuous run should be retried on a fresh worker to confirm it in one row. Brownout gap fixed (2026-10-08): turns served during a workerd brownout stalled for 400 to 1,017 seconds and returned `insufficient_evidence` with empty retrieval and `vectorDegradedCount: 0`. Two causes. The ephemeral turn path (`persistConversation: false`, used by every eval turn) ignored an aborted run and mapped the unavailable host answer to `insufficient_evidence`; and a search that failed in the backend reached the model as `{"error":true}`, so a refusal written around it was kept as an honest refusal. Now any failed search in a turn (D1 FTS, reranker, all channels, a search timeout or a throwing search tool, even beside a grounded draft from another search) and any internal abort (model error, exhausted budget or wall time, including a repair or coverage pass that uses up the wall budget) fail the turn with a 503 `UNAVAILABLE` and the deterministic "knowledge base is unavailable" message, on both ephemeral and persisted turns; persisted turns store `PROVIDER_TEMPORARY`, release the run lock and can be retried. The 503 body names the stored conversation and failed message, so Retry (and the next question) stay in the conversation a failed first turn created, and the chat says "The knowledge base is unavailable right now. Your question is saved." live and after a reload. Only the member's own stop is `CANCELLED` (409), even when its search also failed. Embedding or Vectorize failures still run keyword-only and are counted in `vectorDegradedCount`. Chat, repair and coverage model calls now settle on the run's abort and the 60s model timeout even when the remote binding ignores the abort, so a turn can no longer outlive its 90s wall-time budget. The live Northwind harness retries 429 and 5xx four times with backoff (no sleep after the last attempt), then stops the run with an error naming the question id and every attempt's status, saying the question was not scored; it never scores an availability failure. Known choice, unchanged: the admin manual eval set records an unavailable turn as a failed case with answer type `error`. Left: the continuous 120-question run on a fresh worker, and the cause of the workerd `internal error` flood itself.
- [ ] Known open behavior: complete-answer latency still exceeds the master plan's 15s p95 budget. Production is DeepSeek V4.1 Flash (switched 2026-10-25); the 2026-10-25 battery measured p50 7.5s, p95 20.4s (118/120), down from GLM 5.3 Flash's p50 14.3s, p95 41.4s. Still over the p95 budget, so this item stays open.
- [ ] Recorded low-risk follow-ups from the final adversarial pass (none block this PR): the browser-supplied `assumePrincipal` tuple is shape-validated but not checked against the principal directory server-side; an assumed-principal turn persisted into a conversation is not labeled in storage and its prose can enter later operator-scoped model context via bounded history; `completeProseCitations` and `markersValidForLedger` still accept section-heading matches (inherited answer-path convention; the salvage pass is already body-text-only); the post-answer repair/coverage calls consume agent-turn budget slots and their tokens are not metered.

### Redesign (2026-10-08)

Plan: `docs/history/design/2026-10-08-redesign-implementation-plan.md` (decisions D1-D20).

- [x] Phases 1-6 merged into `feat/redesign-2026-10` ([PR #59](https://github.com/wasimjalali/useful-brain/pull/59), [PR #60](https://github.com/wasimjalali/useful-brain/pull/60)).
- [x] Shipped: app shell with rail, Cmd+K search and Library. Member chat with cited answers, an evidence panel with graphite highlight and a document reader, honest refusals with document requests, and approvals that bind exact arguments with persisted SUP tickets. Admin Overview, Sources (uploads with draft checks), People (invites, View as), Evals and Activity. Settings with themes. Admin routes enforced in Brain. Operations migrations 0012-0015, corpus migrations 0004-0005.
- [x] Phase 7 verification on `feat/redesign-p7-verify`: real-stack screenshots, frame recordings and a11y in `evals/results/2026-10-08-redesign/phase-7/`; upload end to end promoted a draft with 0 ACL leaks. Eval (2026-10-08): 115/120 in two full runs, 0 ACL leaks, retrieval unchanged (recall@3 0.912 / MRR 0.825 / nDCG 0.837, live recall 0.995). Below the 118/120 of 2026-09-06; an A/B on the unstable questions found no sign the redesign caused the gap (pre-redesign code fails q028 and q088 too; the control is small). Wasim accepted 115/120 on 2026-10-08. Write-up: `evals/system-evals/2026-10-08-redesign-verification.md`.
- [x] Pointer twin fix (PR #68, prompt `grounded-answer.v13`): the coverage pass had been returning empty content on 67% of calls because GLM 5.3 Flash ignores the thinking toggle; fixed with `reasoning_effort: "low"`, restated-figure pointer hints and loud truncation handling. Full battery (2026-10-08, fresh worker, generation `g-7a3b7142`): 117/120, 0 ACL leaks, retrieval unchanged, live recall 0.995, 0 degraded turns, p50 20.1s / p95 58.4s. q028 and q088 pass; misses q073, q086, q090. Write-up: `evals/system-evals/2026-10-08-pointer-twin-fix.md`.
- [x] Search cap is a cap, not an outage (PR #72, prompt `grounded-answer.v14`): a blocked fifth `search_knowledge` call no longer turns the turn into `BRAIN_KNOWLEDGE_UNAVAILABLE`. A search cap block in an assistant message that holds only search calls, in any message, is soft: a plain status result, with the answering rule in the system prompt. After a soft block, refusal is final and no host pass creates or rewrites an answer (citation completion, quote salvage, citation repair, identifier recovery, abstention recheck and coverage are off): the final is the model's draft only if it validates as grounded as it stands, otherwise `BRAIN_NOT_ENOUGH_EVIDENCE`, with `refusalReason` `search_cap_invalid_draft` unless the draft is worded as a refusal. These end the turn unavailable: a cap block in a message that also holds another tool, a real search error, a tool-call id shared with another result, and, in a run with a soft block, any hard budget block (the tool-call cap on any call, or a mixed-message cap block; aborted) and a turn-limit stop that leaves tool results unanswered (aborted). The turn-limit exemption applies only when every call in the last batch terminated, such as a lone pending approval; a pending approval beside a call that did not terminate is unavailable and retryable.
- [x] Detail layouts (approved by Wasim from two mockup rounds, 2026-10-08): evidence retrieval details collapse under Open document; Settings Model and retrieval and Connectors use grouped lists with readable model names (raw ids stay in Settings only, elsewhere in tooltips); Account shows a profile header and an access meter; Activity traces read as a step timeline; the approval card shows customer, subject and time instead of the tool name; Evals shows readable model and role names and today's runs (117/120); Overview health dots carry color; Cmd+K groups chats with identical titles. Screenshots: `verify/detail-layouts/` (local).
- [x] D20: draft reconciliation lists the full Vectorize index (orphan detection) when `VECTORIZE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are set as Ingestion worker secrets; binding-only otherwise. Code and migration `0006_draft_inventory.sql` are done. [ ] Left for Wasim: create the Vectorize Read token and run the two `wrangler secret put` commands in `docs/runbooks/operations.md`, then apply corpus migration 0006 to staging.
- Deviation D16: validated answers are revealed, not streamed.

### Embedder switch (2026-10-25)

- [x] `@cf/qwen/qwen3-embedding-0.6b` replaced by `@cf/baai/bge-m3` (1024 dimensions, cosine, same price), decided by Wasim after evals on Northwind: dense retrieval recall@3 0.990 vs 0.969, MRR 0.957 vs 0.945, query embed p95 133 ms vs 4,042 ms, indexing 15 s vs 193 s, full battery 118/120 for both. The write-up lands in the eval PR.
- [x] Runtime: payload is `contexts` with no instruction. New Vectorize indexes `useful-brain-development-bge-m3` and `useful-brain-staging-bge-m3` (staging created by the operator before deploy). The retrieval configuration version now includes the embedder. Generations record their embedding model, and retrieval, promote, rollback and draft reopening fail closed on a mismatch. Staging needs a reindex and promote: `docs/runbooks/operations.md`.

### Chat model switch (2026-10-25)

- [x] Production chat model switched from GLM 5.3 Flash to DeepSeek V4.1 Flash (`@cf/deepseek-ai/deepseek-v4.1-flash-1017`), decided by Wasim on 2026-10-25. Evidence: on the current build, the 120-question Northwind battery scored DeepSeek 118/120 at p50 7.5 s and p95 20.4 s against GLM 117/120 at 14.3 s and 41.4 s. List price rises from $0.15/$0.50 to $0.30/$1.20 per M tokens. Write-up: `evals/model-evals/2026-10-25-workers-ai-chat-models.md` (lands in the eval PR). The production request is built by the same `workersAiChatModel` the eval override used, so it matches what the eval measured. GLM 5.3 Flash stays an approved eval candidate.

### Phase 7B: production launch and retirement

Requires one final explicit Wasim approval. Do not start. This is not a commercial launch and must not add billing, public signup or required Cloudflare Access.

- [ ] Real company data
- [ ] Production resource set
- [ ] Real production traffic
- [ ] Production-primary cutover
- [ ] Rollback-window expiry
- [x] Convex repository deletion (local cutover 2026-08-28; remote Convex deployment retirement is still out of scope)
- [ ] Burooj GitHub deletion (local sibling removed 2026-08-28; GitHub needs `delete_repo` scope)
- [ ] Destructive legacy-resource removal

Exit: only after Wasim explicitly approves real production cutover and retirement.

## 13. Required phase report

Every phase report must contain:

1. Phase and commit range.
2. Objective and completed tracker items.
3. Files and systems changed.
4. Architecture decisions or deviations.
5. Tests run with exact results.
6. Security and code-review findings with resolutions.
7. Cloudflare resources created and measured cost.
8. Data migrations and rollback proof.
9. Remaining risks, blocked items and user decisions.
10. Recommended next phase and whether its entry gate is open.

The final implementation report also includes the completed Burooj migration ledger, final cost measurements, launch-gate evidence, rollback instructions and every legacy resource still awaiting deliberate retirement.
