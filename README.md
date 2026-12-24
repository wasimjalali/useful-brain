# Useful Brain

Useful Brain is a knowledge agent that answers questions about a company corpus and proves every answer. It retrieves only the evidence the asking person is allowed to read, cites a verbatim source for every factual sentence and refuses when the evidence isn't there. Actions wait for your approval. It's a web app on Cloudflare (Workers, D1, Vectorize, Workers AI) with a Next.js workspace.

It's a portfolio project on synthetic data: no billing and no tenants. Local development signs you in as the loopback operator on `127.0.0.1`. Staging uses email and password sessions.

![Useful Brain chat with a cited answer and the evidence panel open.](docs/images/readme/chat-evidence-light.png)

## What you can do

**Members**

- **Chat with cited answers.** Every factual sentence cites a source. Citations link to the evidence panel.
- **Evidence panel.** Hovering a citation highlights the passage. Open a source in the document reader to see the exact spans the answer used.
- **Honest refusals.** When the evidence isn't there, the answer says so and offers a document request.
- **Approvals.** An action binds the exact arguments you approve. An approved action creates a persisted `SUP` ticket.
- **Library and Cmd+K search.** Browse the documents you can read, or jump to one from anywhere.
- **Settings.** Light, dark or system theme.

**Admins**

- **Overview.** Questions, answer quality and system health.
- **Sources.** Upload documents, build a draft, review its checks, then promote it.
- **People.** Invite people, manage groups and use View as to see the app the way a member does.
- **Evals.** The latest run, by category.
- **Activity.** Every question with its redacted trace.

The admin role grants no read rights. Admins see questions and traces, never evidence text.

![A cited answer in dark mode, with its two sources and the starter questions.](docs/images/readme/chat-answer-dark.png)

![The Library: every document you can read, filtered by department, with who can read each one.](docs/images/readme/library-light.png)

![Settings in dark mode, open on Appearance.](docs/images/readme/settings-dark.png)

These screenshots are the CI suite's own Linux baselines (`e2e/visual.spec.ts-snapshots/`), taken at 1440px on the model-free demo stack. Dates and ids show as dots because the suite masks them.

## What it enforces

- **ACL before retrieval.** Authorization filters run in the stores, before fusion, reranking, prompt construction and citation. Denied chunks never reach the model, the traces or the user.
- **Verbatim grounding.** A host-side validator accepts an answer only when each factual sentence is copied from retrieved evidence and cited with current-turn labels. The model can't waive this.
- **Honest refusals.** Missing or below-floor evidence returns `insufficient_evidence` instead of a fluent guess.
- **Approvals for actions.** Mutating tools stop at `pending_approval`. Approval binds the normalized arguments and an idempotency key, and any change invalidates it. High-risk tools are denied.
- **Replayable answers.** Conversations store exact evidence snapshots, so you can inspect an answer after the corpus changes.
- **Safe corpus promotion.** Uploads build a draft generation that must pass reconciliation and the ACL guard before promotion. A failed draft never touches the active generation.

## The eval story: 72% to 98.3% without touching the scorer

The battery behind these numbers (history: the demo company is Brightwell now) is 120 locked questions over a 65-document synthetic corpus (Northwind) with document-level ACLs: 70 factual, 17 trap, 13 permission, 10 unanswerable and 10 multi-hop. The scoring rules are harsh and were never loosened. A multi-hop answer must cite every gold document. Permission and unanswerable questions must return `insufficient_evidence`. Retrieving any forbidden document is a fail, whatever the answer.

| Run | Score | Notes |
| --- | --- | --- |
| Pre-repair baseline (2026-08-30) | 77/107 (72%) | 13 permission questions couldn't be scored |
| Pass 1: honest measurement (2026-08-31) | 95/120 (79.2%) | all 120 scored, multi-hop 0/10 |
| Pass 2: answer-layer repair (2026-08-31) | 114/120 (95.0%) | multi-hop 9/10, zero ACL leaks, zero forbidden retrievals |
| Pass 3: pointer-triggered coverage (2026-09-06) | **118/120 (98.3%)** | corpus-agnostic fixes only, unanswerable 10/10 |
| Current chat model (2026-10-25) | **118/120 (98.3%)** | DeepSeek V4.1 Flash on the fixed build, zero leaks |

Full runs on this battery vary between 115 and 118 since September, always with zero leaks, so each write-up states the run it measured. Every gain through September came from the answer layer, with retrieval locked. On 2026-10-25 the embedder moved to BGE-M3 (118/120 on the old and new embedder) and the chat model to DeepSeek V4.1 Flash. No scoring rule has changed.

The write-ups are in [`evals/`](evals/README.md), backed by frozen results in [`evals/results/`](evals/results/):

- [From 72% to 95%: repairing a grounded RAG agent without touching the scorer](evals/system-evals/2026-08-31-northwind-grounding-repair.md)
- [Pointer-triggered coverage: 116 to 118 without fitting the corpus](evals/system-evals/2026-09-06-northwind-pointer-coverage.md)
- [DeepSeek V4.1 Flash against GLM 5.3 Flash, and the search cap it exposed](evals/model-evals/2026-10-25-workers-ai-chat-models.md)

## Architecture

```mermaid
flowchart LR
    U[Browser] --> W[Web Worker: Next.js on OpenNext]
    W --> B[Brain Worker: retrieval, grounding, policy, Pi Agent Core]
    B --> CDB[(Corpus D1: documents, ACL, FTS5)]
    B --> ODB[(Operations D1: conversations, runs, evals)]
    B --> V[(Vectorize: rebuildable vector projection)]
    B --> WA[Workers AI: chat, embeddings, reranker]
    W --> I[Ingestion Worker] --> CDB
```

Hybrid retrieval fuses D1 FTS5 keyword search with Vectorize dense search, both ACL-filtered in the store. It rescores keywords over the allowed set only, reranks with a cross-encoder and applies an eval-calibrated relevance floor. D1 is authoritative. Vectorize is a rebuildable projection, reconciled against D1 before any generation is promoted. Uploads land in R2, and Queues and Workflows run ingestion and approval resume. More in [docs/architecture.md](docs/architecture.md).

Models, all on Workers AI and chosen by measured evals: `@cf/deepseek-ai/deepseek-v4.1-flash-1017` (DeepSeek V4.1 Flash) for chat, `@cf/baai/bge-m3` for embeddings and `@cf/baai/bge-reranker-base` for reranking.

## Stack

- Next.js 16 App Router, React 19, TypeScript and Tailwind v4, on Cloudflare Workers through OpenNext.
- UI on the `ui-base` foundation (shadcn/ui on Radix primitives), with Useful Brain's own palette, type and layout on top. See [DESIGN.md](DESIGN.md).
- Cloudflare Workers, D1, Vectorize, R2, Queues, Workflows, Durable Objects and Workers AI.
- Pi Agent Core for the model and tool loop. No other agent framework.
- Vitest (jsdom, plus workerd for the Brain and Ingestion Workers), Playwright and ESLint.

## Run it locally

Requires Node.js 22.19+ and npm.

```bash
npm install
npm run preview:cf
```

That builds OpenNext, applies local D1 migrations and starts `wrangler dev` with the web, Brain and Ingestion Workers connected over Service Bindings. The app serves on `http://127.0.0.1:8787` as the loopback admin. If the corpus is empty, seed the Brightwell corpus rather than upload it (`docs/runbooks/operations.md`, "Seeding the Brightwell corpus"), reindex and promote it, then ask a question and open the evidence panel.

To seed demo people into the local database:

```bash
DEMO_PASSWORD=<choose a password> npm run seed:demo
```

Check a change with:

```bash
npx tsc --noEmit
npm run typecheck:workers
npm run lint
npm test
```

CI runs those plus `npm run build`, the Wrangler dry runs, a dependency audit and the Playwright suite: every screen in light and dark with an axe check, plus the member and admin flows on the model-free demo stack. Every deploy runs from CI too, never from a laptop ([docs/ci.md](docs/ci.md)).

## Public demo

[brain.usefulbuild.com](https://brain.usefulbuild.com) is the real app on the synthetic Brightwell corpus, with no model behind it. Every visitor is signed in as their own demo admin. Six starter questions answer with verbatim, cited sentences from the right document. Other questions get the not-enough-evidence answer, and nothing a visitor does changes the shared data. The `/open` page is the landing page, with the latest eval score and a link to this repo. CI deploys it on every merge to `main` and keeps its data in step; the steps are in [docs/runbooks/demo.md](docs/runbooks/demo.md).

## Repo map

- `src/`: the Next.js app (member and admin routes), UI components and the shared logic Brain imports (`src/lib/`).
- `workers/brain/`: identity, conversations, retrieval, grounding, approvals and evaluations.
- `workers/ingestion/`: upload finalization and the draft-generation workflow.
- `migrations/`: forward-only D1 migrations for the corpus and operations databases.
- `content/brightwell/`: the 91-document synthetic corpus in eight formats (Markdown, PDF, scanned PDF, Word, Excel, CSV, PNG and JPEG), its 120-question locked set and a tuning set. `content/brightwell-source/` holds the fact sheet and the text behind every rendered file.
- `content/northwind/`: the earlier 65-document Markdown corpus and its 120-question battery, frozen as history for the benchmark the Evals screen shows.
- `evals/`: eval write-ups and frozen results.
- `docs/`: architecture, the master plan, runbooks, decisions and the backlog. [docs/README.md](docs/README.md) indexes it.

## Contributing

Start with [AGENTS.md](AGENTS.md). It covers the stack, commands, how work lands and the invariants that must not break. The other guides:

- [REVIEW.md](REVIEW.md): review lanes, severity and merging.
- [VERIFY.md](VERIFY.md): what tests to write and how to prove a change.
- [DESIGN.md](DESIGN.md): the design bar, tokens and UI copy.
- [FEATURE_MAP.md](FEATURE_MAP.md): every screen and flow with the tests that cover it.

The roadmap is the `theme` issues on GitHub, in the order of the pinned Roadmap issue ([#87](https://github.com/wasimjalali/useful-brain/issues/87)). Open fixes are `backlog` issues; older ones are still in [docs/backlog.md](docs/backlog.md).

## License

[MIT](LICENSE)
