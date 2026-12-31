# Useful Brain

**A production-grade knowledge agent that answers questions from a company's documents and proves every answer.** It retrieves only what the person asking is allowed to read, cites a verbatim source for every factual sentence and refuses when the evidence isn't there.

Open source under MIT, built to deploy to your own Cloudflare account.

**[Try the public demo](https://brain.usefulbuild.com)** · [Deploy it](#deploy-it) · [Architecture](docs/architecture.md) · [Evals](evals/README.md)

![A cited answer beside the Evidence panel, which highlights the exact sentences it used.](docs/images/readme/chat-evidence.jpg)

- **Access control before retrieval.** Departments, roles and groups decide who can read each document. Denied text never reaches the model.
- **Measured, not assumed.** 116 of 120 locked questions right on Brightwell, a made-up company with 91 documents in eight formats, with zero access leaks. One of the four misses is a question it answered when it should have refused. [See the result](evals/system-evals/2026-12-29-trademark-guide.md).
- **Hybrid search.** Keyword and vector search, fused and reranked, with a calibrated relevance floor.
- **Safe updates.** New documents build a draft that must pass its checks before anyone sees it, and a failed draft never touches the live version.
- **Shipped through CI.** Type checks, unit tests, browser tests, accessibility checks and a dependency audit run on every pull request. Deploys run migrations and a health check, with a documented rollback.

## What you can do

**Members**

- **Chat with cited answers.** Every factual sentence cites a source. Hover a citation to read its passage, or click it to open the document there.
- **Evidence panel.** Every passage the answer cites, with the sentences it used highlighted, and the ones it read but didn't cite.
- **Honest refusals.** When the evidence isn't there, the answer says so, lists the closest documents you can read and offers a document request.
- **Approvals.** An action binds the exact arguments you approve. An approved action creates a persisted `SUP` ticket.
- **Dictation.** Speak a question instead of typing it. The speech model runs in your browser, so the recording never leaves your computer.
- **Library and Cmd+K search.** Browse the documents you can read, ask about just one, or jump to one from anywhere.
- **Claude and ChatGPT.** Connect either one to search and read the documents you can read, and nothing else. It's off until an admin turns it on.
- **Settings.** Light, dark or system theme, and the apps you connected.

**Admins**

- **Overview.** Questions, answer quality and system health.
- **Sources.** Upload documents or sync them from GitHub and Google Drive, review the draft's checks, then promote it.
- **To fix.** Questions with no answer, answers people voted down, overdue documents and documents that disagree, each with its next step, such as a drafted answer to check.
- **People.** Invite people, manage groups and use View as to get the answers a member would, without their private documents.
- **Evals.** Run the test questions on the live model and see what passed and what failed.
- **Activity.** Every question with its redacted trace, and every admin change.
- **Settings.** Connect GitHub and Google Drive, name the workspace, turn Claude and ChatGPT access on and revoke the Support desk.

The admin role grants no read rights. Admins see questions and traces, never evidence text.

### Answers from tables, in dark mode

![A pay schedule table answered from a policy, with the matching cells highlighted in the evidence.](docs/images/readme/chat-table-dark.jpg)

### Access by department and role

![People: each person's role, department and how many of the 91 documents they can read.](docs/images/readme/people.jpg)

### Documents and who can read them

![Sources: the live version of the knowledge base, with each document's department, readers and chunks.](docs/images/readme/sources.jpg)

### Health and answer quality

![Overview: system health, questions, cited answers, answer time and what needs fixing.](docs/images/readme/overview.jpg)

The screenshots show the real app on the synthetic Brightwell company. Test chats are hidden from the sidebar.

## What it enforces

- **ACL before retrieval.** Authorization filters run in the stores, before fusion, reranking, prompt construction and citation. Denied chunks never reach the model, the traces or the user.
- **Verbatim grounding.** A host-side validator accepts an answer only when each factual sentence is copied from retrieved evidence and cited with current-turn labels. The one exception is a sum of two cited figures, which code checks, works out and writes. The model can't waive this.
- **Honest refusals.** Missing or below-floor evidence returns `insufficient_evidence` instead of a fluent guess.
- **Approvals for actions.** Mutating tools stop at `pending_approval`. Approval binds the normalized arguments and an idempotency key, and any change invalidates it. High-risk tools are denied.
- **Replayable answers.** Conversations store exact evidence snapshots, so you can inspect an answer after the corpus changes. A source shows only while you can still read it.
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

Full runs on this battery vary between 115 and 118 since September, always with zero leaks, so each write-up states the run it measured. Every gain through September came from the answer layer, with retrieval locked. On 2026-10-25 the embedder moved to BGE-M3 (118/120 on the old and new embedder) and the chat model to DeepSeek V4.1 Flash. No scoring rule changed on this battery.

The app now runs on a harder corpus: Brightwell, 91 documents in eight formats, with its own locked set of 120 questions. It scores 116/120 in the [newest locked run](evals/system-evals/2026-12-29-trademark-guide.md) on today's settings (2026-12-29, relevance floor 0.035), with zero leaks. The run before it, on the same code, also scored 116.

**It answered one question it must refuse, in both runs.** The question asks whether unused sick days move from Denver to Toronto. The policy that settles it is closed to the person asking. Instead of refusing, the app gave the general sick-day rules from documents they can read and said it couldn't find part of the answer. The other 25 questions that must be refused were refused. The other three misses in the newest run are two incomplete answers and a refusal of a question the documents answer.

The [answer key changed](evals/system-evals/2026-12-29-answer-key.md) that day: it now accepts every document that states the fact, and checks that the answer states it. Scores from before then don't compare. On the new key, the last run at the old floor of 0.05 scored [115](evals/system-evals/2026-12-29-whole-answers.md).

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
    B --> WA[Workers AI: chat, embeddings, reranker, image reading]
    B --> Q[(R2 and Queues: uploads and syncs)] --> I[Ingestion Worker]
    B -- Service Binding: Drive access --> I
    I --> CDB
    I --> V
    I --> WA
```

Hybrid retrieval fuses D1 FTS5 keyword search with Vectorize dense search, both ACL-filtered in the store. It rescores keywords over the allowed set only, reranks with a cross-encoder and applies an eval-calibrated relevance floor. D1 is authoritative. Vectorize is a rebuildable projection, reconciled against D1 before any generation is promoted. Uploads land in R2, and Queues and Workflows run ingestion and approval resume. More in [docs/architecture.md](docs/architecture.md).

Models, all on Workers AI and chosen by measured evals: `@cf/deepseek-ai/deepseek-v4.1-flash-1214` (DeepSeek V4.1 Flash) for chat, `@cf/baai/bge-m3` for embeddings, `@cf/baai/bge-reranker-base` for reranking and `@cf/mistralai/mistral-small-3.1-24b-instruct` (Mistral Small 3.1) for reading images and scanned pages.

## Stack

- Next.js 16 App Router, React 19, TypeScript and Tailwind v4, on Cloudflare Workers through OpenNext.
- UI on the `ui-base` foundation (shadcn/ui on Radix primitives), with Useful Brain's own palette, type and layout on top. See [DESIGN.md](DESIGN.md).
- Cloudflare Workers, D1, Vectorize, R2, KV, Queues, Workflows, Durable Objects and Workers AI.
- Pi Agent Core for the model and tool loop. No other agent framework.
- Vitest (jsdom, plus workerd for the Brain and Ingestion Workers), Playwright and ESLint.

## Run it locally

Requires Node.js 22.19+, npm 10 and a Cloudflare account. The databases and files are local, but Workers AI and Vectorize run on your account (AI usage is billed there), so sign in with `npx wrangler login` and create the development index first ([operations.md](docs/runbooks/operations.md), "Moving an environment to a new embedding model or index").

```bash
npm install
npm run preview:cf
```

That builds OpenNext, applies local D1 migrations and starts `wrangler dev` with the web, Brain and Ingestion Workers connected over Service Bindings. The app serves on `http://127.0.0.1:8787` as the loopback admin. If the corpus is empty, seed the Brightwell corpus rather than upload it ([operations.md](docs/runbooks/operations.md), "Seeding the Brightwell corpus"), reindex and promote it, then ask a question and open the evidence panel.

To seed demo people into the local database:

```bash
DEMO_PASSWORD=<at least 12 characters> npm run seed:demo
```

Check a change with:

```bash
npx tsc --noEmit
npm run typecheck:workers
npm run lint
npm test
```

Local development signs you in as the loopback operator on `127.0.0.1`. Deployed environments use email and password sessions.

CI runs those plus `npm run build`, the Wrangler dry runs, a dependency audit and the Playwright suite: every screen in light and dark with an axe check, plus the member and admin flows on the model-free demo stack. Every deploy runs from CI too, never from a laptop ([docs/ci.md](docs/ci.md)).

## Deploy it

Useful Brain runs on your own Cloudflare account, and GitHub Actions does every deploy.

1. **Create the resources.** Two D1 databases, an R2 bucket, the queues, a Vectorize index and a KV namespace. [docs/runbooks/preview.md](docs/runbooks/preview.md) has the commands for all but the KV namespace: put `staging` where they say `preview`. [docs/runbooks/operations.md](docs/runbooks/operations.md), "Claude and ChatGPT access", has that one, and the token permission it needs (**Workers KV Storage: Read**).
2. **Point the config at them.** In the `staging` block of `wrangler.jsonc` and `workers/*/wrangler.jsonc`, set your D1 database ids, your KV namespace id, your domain (the route, `TURNSTILE_HOSTNAMES` and Brain's `PUBLIC_ORIGIN`), your Turnstile site key and your connector public key (make the pair first: [operations.md](docs/runbooks/operations.md), "Connector token key pair"). Keep the `useful-brain-*` resource names: they belong to your own Cloudflare account, so they can't clash with ours, and the deploy workflow and tests rely on them. Leave the `demo` block alone.
3. **Add the secrets.** Put your Cloudflare token, the app's secrets and the `APP_URL` variable in a GitHub Environment named `staging`. [docs/ci.md](docs/ci.md) lists each one. `CONNECTOR_TOKEN_PRIVATE_KEY` goes straight onto the Ingestion Worker instead, before the first deploy ([operations.md](docs/runbooks/operations.md), "Connector token key pair").
4. **Turn deploys on.** Set the repository variable `DEPLOY_ENABLED` to `true`. From then on, a merge to `main` runs CI, copies the 284 MB speech model for dictation into your bucket (the first time only), applies the migrations, deploys the three Workers and checks the app's health. The public demo below deploys only from this repository, so your copy skips it.
5. **Create the first admin and add documents.** Follow [docs/runbooks/operations.md](docs/runbooks/operations.md).

To undo a release, see [docs/runbooks/rollback.md](docs/runbooks/rollback.md).

**Where it stands:** the full app is live on a staging deployment with real models and synthetic data. It hasn't held real company data yet. Each deployment serves one company, and there's no billing.

## Public demo

[brain.usefulbuild.com](https://brain.usefulbuild.com) is the real app on the synthetic Brightwell corpus, with no model behind it. Every visitor is signed in as their own demo admin. Six starter questions answer with verbatim, cited sentences from the right document. Other questions get the not-enough-evidence answer, and nothing a visitor does changes the shared data. The `/open` page is the landing page, with the latest eval score and a link to this repo. CI deploys it on every merge to `main` and keeps its data in step; the steps are in [docs/runbooks/demo.md](docs/runbooks/demo.md).

## Repo map

- `src/`: the Next.js app (member and admin routes), UI components and the shared logic Brain imports (`src/lib/`).
- `workers/brain/`: identity, conversations, retrieval, grounding, approvals, evaluations and the Claude and ChatGPT connection.
- `workers/ingestion/`: upload finalization, GitHub and Google Drive syncs and the draft-generation workflow.
- `migrations/`: forward-only D1 migrations for the corpus and operations databases.
- `content/brightwell/`: the 91-document synthetic corpus in eight formats (Markdown, PDF, scanned PDF, Word, Excel, CSV, PNG and JPEG), its 120-question locked set, follow-up conversations and tuning sets. `content/brightwell-source/` holds the fact sheet and the text behind every rendered file.
- `content/northwind/`: the earlier 65-document Markdown corpus and its 120-question battery, frozen as history.
- `content/policy-dates/` and `content/conflicts/`: small synthetic sets for the policy-dates and conflict evals.
- `evals/`: eval write-ups, harnesses and frozen results.
- `e2e/`: the Playwright specs and their screenshots.
- `scripts/`: the corpus builds, demo seeding, deploy preflight and CI checks.
- `docs/`: architecture, the master plan, feature files, runbooks and decisions. [docs/README.md](docs/README.md) indexes it.

## Contributing

Start with [AGENTS.md](AGENTS.md). It covers the stack, commands, how work lands and the invariants that must not break. The other guides:

- [REVIEW.md](REVIEW.md): review lanes, severity and merging.
- [VERIFY.md](VERIFY.md): what tests to write and how to prove a change.
- [DESIGN.md](DESIGN.md): the design bar, tokens and UI copy.
- [FEATURE_MAP.md](FEATURE_MAP.md): every screen and flow with the tests that cover it.

The roadmap is the `theme` issues on GitHub, in the order of the pinned Roadmap issue ([#87](https://github.com/wasimjalali/useful-brain/issues/87)). Open fixes are `backlog` issues.

## License

[MIT](LICENSE)
