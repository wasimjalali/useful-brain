# Useful Brain

Useful Brain is a knowledge agent that answers questions about a company corpus and proves every answer. It retrieves only the evidence the asking principal is allowed to read, cites a verbatim source for every factual sentence and refuses when the evidence isn't there. It runs entirely on Cloudflare (Workers, D1, Vectorize, Workers AI) with a Next.js workspace.

This is a portfolio knowledge agent: no billing and no tenant switching. Local development still uses loopback on `127.0.0.1`. Staging uses email/password sessions (`IDENTITY_MODE=session`).

![Useful Brain chat with a cited answer and the evidence panel open.](evals/results/2026-10-08-redesign/phase-7/02-chat-answer-evidence-light.png)

The same view in the dark theme:

![Useful Brain chat with a cited answer in the dark theme.](evals/results/2026-10-08-redesign/phase-7/02-chat-answer-evidence-dark.png)

## What you can do

**Members**

- **Chat with cited answers.** Every factual sentence cites a source. Citations link to the evidence panel.
- **Evidence panel.** Hovering a citation highlights the passage in graphite. Open a source in the document reader to see the exact spans the answer used.
- **Honest refusals.** When the evidence isn't there, the answer says so and offers a document request.
- **Approvals.** Actions bind the exact arguments you approve. Approved actions create a persisted SUP ticket.
- **Library and Cmd+K search.** Browse the documents you can read, or jump to one from anywhere.
- **Settings.** Light, dark or system theme.

**Admins**

- **Overview.** Questions, answer quality and system health at a glance.
- **Sources.** Upload documents, build a draft, review its checks, then promote it.
- **People.** Invite people, manage groups and use View as to see the product the way a member does.
- **Evals.** The latest run, by category.
- **Activity.** Every question with its redacted trace.

The admin role grants no read rights. Admins see questions and traces, never evidence text.

![A cited answer awaiting approval, then done with a SUP ticket.](evals/results/2026-10-08-redesign/phase-7/05-chat-approval-done-light.png)

![The document reader with the cited spans highlighted.](evals/results/2026-10-08-redesign/phase-7/07-document-reader-spans-light.png)

![The admin Overview.](evals/results/2026-10-08-redesign/phase-7/10-overview-light.png)

![Sources with an uploaded draft whose checks passed.](evals/results/2026-10-08-redesign/phase-7/11-sources-draft-passed-light.png)

![The evidence sheet on a phone.](evals/results/2026-10-08-redesign/phase-7/18-mobile-evidence-sheet.png)

## The eval story: 72% to 98.3% without touching the scorer

The system is measured against a locked 120-question battery over a 65-document synthetic corpus (Northwind) with document-level ACLs: 70 factual, 17 trap, 13 permission, 10 unanswerable and 10 multi-hop questions. The scoring rules are harsh and were never loosened: a multi-hop answer must cite every gold document, permission and unanswerable questions must return `insufficient_evidence`, and retrieving any forbidden document is a fail regardless of the answer.

| Run | Score | Notes |
| --- | --- | --- |
| Pre-repair baseline | 77/107 (72%) | 13 permission questions couldn't be scored |
| Pass 1: honest measurement | 95/120 (79.2%) | all 120 scored, multi-hop collapsed to 0/10 |
| Pass 2: answer-layer repair | 114/120 (95.0%) | multi-hop 9/10, zero ACL leaks, zero forbidden retrievals |
| Pass 3: pointer-triggered coverage (2026-09-06) | **118/120 (98.3%)** | corpus-agnostic fixes only, unanswerable 10/10 |
| Current chat model (2026-10-25) | **118/120 (98.3%)** | DeepSeek V4.1 Flash on the fixed build, zero leaks |

Full runs on this battery vary by a few questions (115 to 118 since September, always with zero leaks), so each report states the run it measured. Every gain through September came from the answer layer, with retrieval locked. Every scoring rule stayed locked the whole time. The full campaign write-ups live in [`evals/`](evals/):

- [From 72% to 95%: repairing a grounded RAG agent without touching the scorer](evals/system-evals/2026-08-31-northwind-grounding-repair.md)
- [Pointer-triggered coverage: 116 to 118 without fitting the corpus](evals/system-evals/2026-09-06-northwind-pointer-coverage.md)
- [DeepSeek V4.1 Flash against GLM 5.3 Flash](evals/model-evals/2026-10-25-workers-ai-chat-models.md)
- [Chat model bake-off: GLM 5.3 Flash confirmed across seven candidates](evals/model-evals/2026-08-31-chat-model-bakeoff.md)

Frozen result snapshots back every report in [`evals/results/`](evals/results/).

![The admin Evals page for the locked Northwind campaign.](evals/results/2026-10-08-redesign/phase-7/14-evals-light.png)

## What it enforces

- **ACL before everything.** Authorization filters run before fusion, reranking, prompt construction and citation. Denied chunks never reach the model, the traces or the user.
- **Verbatim grounding.** A host-side validator only accepts answers whose every sentence is a span of retrieved evidence, cited with current-turn labels. The model can't waive this.
- **Honest refusals.** Missing or below-floor evidence returns `insufficient_evidence` instead of a fluent guess.
- **Replayable answers.** Conversations persist exact evidence snapshots, so an answer can be inspected after the corpus changes.
- **Safe corpus promotion.** Versioned corpus generations with explicit promotion; a failed index build never touches the active generation.

## Architecture

```mermaid
flowchart LR
    U[Operator browser] --> W[Web Worker: Next.js on OpenNext]
    W --> B[Brain Worker: retrieval, grounding, policy, Pi Agent Core]
    B --> CDB[(Corpus D1: documents, ACL, FTS5)]
    B --> ODB[(Operations D1: conversations, runs, evals)]
    B --> V[(Vectorize: rebuildable vector projection)]
    B --> WA[Workers AI: chat, embeddings, reranker]
    W --> I[Ingestion Worker] --> CDB
```

Hybrid retrieval fuses D1 FTS5 keyword search with Vectorize dense search (both ACL-filtered store-side), rescores keywords over the allowed set only, then reranks with a cross-encoder and applies an eval-calibrated relevance floor. D1 is authoritative; Vectorize is a rebuildable projection with exact inventory reconciliation before any generation is promoted.

Models (all Cloudflare-hosted, selected by measured bake-off): `@cf/deepseek-ai/deepseek-v4.1-flash-1017` (DeepSeek V4.1 Flash) for chat, `@cf/baai/bge-m3` for embeddings, `@cf/baai/bge-reranker-base` for reranking.

## Run it locally

Requires Node.js 22.19+ and npm.

```bash
npm install
npm run preview:cf
```

That builds OpenNext, applies local D1 migrations and starts `wrangler dev` with the web, Brain and ingestion Workers connected over Service Bindings. The app serves on `http://127.0.0.1:8787`. If the corpus is empty, upload the Northwind Markdown files from `content/northwind/` in Sources as an admin, promote the draft once its checks pass, then ask a question and open the evidence panel.

To seed demo people for the local database, set `DEMO_PASSWORD` in your environment and run:

```bash
DEMO_PASSWORD=<choose a password> npm run seed:demo
```

It seeds the local database only.

Verify changes with:

```bash
npx tsc --noEmit
npm run lint
npm test
npm run build
```

## Public demo

[brain.usefulbuild.com](https://brain.usefulbuild.com) is the interactive demo: the real app on the synthetic Northwind corpus, with no model behind it. Every visitor is signed in as their own demo admin. Six starter questions answer with verbatim, cited sentences from the right document, other questions get the not-enough-evidence answer, and nothing a visitor does changes the shared data. Setup and deploy steps are in [docs/runbooks/demo.md](docs/runbooks/demo.md).

## Repo map

- `workers/brain/`: identity, conversations, retrieval, grounding and evaluations.
- `workers/ingestion/`: corpus ingest workflows.
- `content/northwind/`: the 65-document synthetic corpus and 120-question battery.
- `src/`: Next.js app (member and admin routes), UI components, retrieval helpers and the eval battery.
- `evals/`: blog-ready eval reports and frozen result snapshots.
- `docs/useful-brain-master-plan.md`: the full production architecture plan.

Contributor, safety and migration rules are in [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE)
