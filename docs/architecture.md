# Architecture

The short version. The full contract (data model, generation state machine, retrieval, answer and tool policy, budgets, release gates) is [useful-brain-master-plan.md](useful-brain-master-plan.md). Where this page and the master plan disagree, the master plan wins; fix this page.

## Shape

```mermaid
flowchart LR
    U[Browser] --> W[Web Worker: Next.js on OpenNext]
    W --> B[Brain Worker: retrieval, grounding, policy, Pi Agent Core]
    B --> CDB[(Corpus D1: documents, ACL, FTS5)]
    B --> ODB[(Operations D1: conversations, runs, evals)]
    B --> V[(Vectorize: rebuildable vector projection)]
    B --> OR[OpenRouter: chat, embeddings, re-ranking, image reading]
    B --> Q[(R2 and Queues: uploads and syncs)] --> I[Ingestion Worker]
    B -- Service Binding: Drive access --> I
    I --> CDB
    I --> V
    I --> OR
```

One application and one Cloudflare resource set for each install. Three Workers:

- **Web** (`wrangler.jsonc`, `src/`): Next.js 16 App Router on OpenNext. UI, server actions, the auth proxy (`src/proxy.ts`) and thin API routes. Talks to Brain over a Service Binding.
- **Brain** (`workers/brain/`): identity, conversations (Durable Object run lock), retrieval, grounding, the Pi agent loop, tool policy and approvals, admin routes (`workers/brain/src/routes/`). Most logic lives in shared `src/lib/` modules that Brain imports: `acl`, `auth`, `agent`, `answer`, `retrieve`, `store`, `connectors`, `models`, `demo`.
- **Ingestion** (`workers/ingestion/`): upload finalization, queue consumer and the workflow that builds a draft generation and runs its checks.

Storage and services:

- **Corpus D1**: documents, chunks, ACL metadata, FTS5 keyword index, generations, admin changes queued on the draft and the audit of Sources changes (kept here so each audit row commits in the same batch as its change). Authoritative.
- **Operations D1**: principals, sessions, invites, conversations with evidence snapshots, agent runs, approvals, tickets, evals, audit.
- **Vectorize**: a rebuildable projection of corpus chunks, filtered by generation and `acl_group`.
- **R2**: uploaded source files and, under `dictation-model/`, the speech model the browser downloads for dictation (decision 0025). **Queues and Workflows**: ingestion and approval resume.
- **OpenRouter** (decision 0035): every model call, from Brain and Ingestion, with one client (`src/lib/models/openrouter.ts`). `src/lib/models/models.ts` holds each model, its name, its two or three providers and the re-ranker's floor. Every request allows only providers that keep nothing. Evidence: `evals/`; older choices: [model-selection-report.md](model-selection-report.md).
- **KV** (`OAUTH_KV`, bound on staging, and on a company's install that sets it up): sign-in codes, hashed tokens and app registrations for connected apps. It never decides access: D1 does, on every request.
- **Pi Agent Core** (`@earendil-works/pi-agent-core`): owns the model and tool loop. Cloudflare services give it durability.

Migrations: `migrations/corpus/` and `migrations/operations/`, forward-only, one history per database.

## Identity modes

- **Loopback** (`IDENTITY_MODE=loopback`, `LOOPBACK_RUNTIME=true`): the local operator on 127.0.0.1. Never on a public URL.
- **Session** (`IDENTITY_MODE=session`): email and password, HttpOnly cookie, rows in operations D1. Staging uses it, with no Cloudflare Access in front: the web Worker guards sign-in, invite accept and password reset links with Turnstile and a per-IP limit (decision 0012). There is no public signup: accounts come only from admin-issued, single-use invites, and the first admin's from a link the operator makes with Wrangler (`npm run admin:link`).
- **Access JWT**: optional ported code, not a launch requirement.
- **Demo** (`--env demo`, `DEMO_MODE=true`): each visitor gets their own demo admin, the shared data is read-only, and no model or vector index is bound. Runbook: [runbooks/demo.md](runbooks/demo.md).

## Request path for a question

1. Web resolves the session and calls Brain `/turns` over the Service Binding.
2. Brain resolves the principal and its grants from operations D1 (never from the browser), takes the conversation's run lock and rehydrates history from D1.
3. The Pi loop calls `search_knowledge`. Retrieval filters by ACL in the store (D1 FTS5 and Vectorize), then fuses, rescores, reranks and applies the relevance floor (0.035) over allowed chunks only. Several searches in one model message run at the same time, and their results join the evidence ledger and the turn trace in the message's call order; a message with any tool that isn't a registered read runs one call at a time.
4. The host grounding finalizer validates every paragraph against current-turn evidence. Unsupported answers become `insufficient_evidence`. A sum of two cited figures is worked out and written by the host (decision 0024).
5. The answer and its exact evidence snapshot are stored before the lock is released.

Mutating tools stop at `pending_approval`. An approval binds the normalized arguments and an idempotency key; a Workflow waits for the event, rechecks the binding and resumes once.

## Daily question limits

200 questions a person and 2,000 for the company per UTC day (`src/lib/contracts/question-limits.ts`), counted in operations D1 (`question_counts`, `src/lib/store/question-counts.ts`) before any model call. A chat question is counted in the transaction that claims its request id. View as, evals and drafts in To fix store no chat question, so each counts by itself just before its first model call. A new path that calls the answer model for a person must count too. Brain's cron drops earlier days.

## Claude and ChatGPT (MCP)

Off by default (decision 0023). The web Worker forwards `/mcp`, `/oauth/token`, `/oauth/register` and two `/.well-known` files to Brain without cookies (`src/lib/mcp/forward.ts`), and shows the consent page `/oauth/authorize`. Brain (`workers/brain/src/connected-apps/`) runs OAuth and the two read-only tools, `search` and `fetch`, over the library's own queries as the connected person, read fresh from D1 on each request.

## A person's own file in a chat

Off by default (decision 0028). The browser asks for room (`POST /api/chat-files`), then sends the bytes (`PUT /api/chat-files/:id/content`). Brain (`workers/brain/src/routes/chat-files.ts`) streams them to Ingestion's `readFile` over `DRIVE_ACCESS`, which gives back text or a fixed error code, and keeps only the text in operations D1. It never enters the corpus.

A question sent with `chatFileId` gets two separate steps (`src/lib/brain/execute-turn.ts`): one model call without tools picks quotes that code finds back in the file (`src/lib/answer/file-quotes.ts`, stored in `chat_file_quotes`), and the ordinary run answers from company evidence alone, using the quotes only to word its searches (`src/lib/agent/beside-file.ts`). The page gets the file's side as `file` beside the answer.

## Corpus generations

Uploads stream to R2 and land in one open draft generation. The draft passes reconciliation (D1 against the Vectorize inventory) and the retrieval and ACL guard (0 leaks) before an admin can promote it. Promotion and rollback move a pointer; a failed draft never changes the active generation. The 10 generations that were live last are kept to roll back to; Brain's scheduled job empties older ones and failed drafts ([decision 0034](decisions/0034-old-versions-are-deleted.md)). Runbooks: [runbooks/operations.md](runbooks/operations.md), [runbooks/rollback.md](runbooks/rollback.md).

## Approved packages

Pre-approved for this repo. Anything else is a dependency change (Lane 4, `REVIEW.md`).

- Root production: `@earendil-works/pi-agent-core@0.84.3`, `@earendil-works/pi-ai@0.84.3` (minimum provider imports only) and `typebox@1.3.7`.
- Root development: `@cloudflare/vitest-plugin@1.1.0` and `esbuild@0.28.2` (the OpenNext build and `seed:demo` use it without declaring it). Use `wrangler types`. Don't install `@cloudflare/workers-types` or `@cloudflare/vitest-pool-workers`.
- UI suite (development only, decision 0004): `@playwright/test@1.65.1` and `@axe-core/playwright@4.14.1`. The CI image tag (`mcr.microsoft.com/playwright:v1.65.1-noble`) matches `@playwright/test`; bump them together.
- Connectors: `@modelcontextprotocol/sdk@1.32.2`.
- Connected apps (decision 0023): `@cloudflare/workers-oauth-provider@1.5.0`.
- Markdown (decision 0011): `streamdown@2.8.2` and `remark-breaks@4.0.0`, set up as the in-house agent runs them.
- Dictation (decision 0025): `onnxruntime-web@1.31.1`, the CPU WebAssembly build only. The build copies its two files to `/dictation/<version>/`; the WebGPU ones are over the 25 MiB a static asset may be.
- Corpus build, dev only (Python, never shipped): `reportlab`, `python-docx`, `openpyxl` and `Pillow`, pinned in `scripts/corpus/requirements.txt`. To rebuild the Brightwell renders, run `python3 scripts/corpus/build_brightwell.py` on macOS (its fonts make the output byte-stable).
- Patched transitive `overrides` are allowed after full verification. Never run `npm audit fix --force`.

Not allowed: Convex, Microsoft Foundry, LangChain, LangGraph, CrewAI, Cloudflare Agents SDK or any other agent framework, broad Pi provider bundles, Pi coding-agent packages, and OAuth or SQLite Pi session backends.

## Phase history

Phases 0 to 7A are done (records in [history/](history/README.md)). Phase 7B (production with real company data and a production resource set) needs Wasim's explicit approval and is tracked in issue #86.
