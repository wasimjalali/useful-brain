# Decision records

One short record per decision that shaped this repo (`NNNN-<slug>.md`): its context, the decision and what follows. Ids are unique and never reused. A record is never deleted; a changed decision gets a new record that names the one it replaces.

Decisions made before these records live in the master plan (`docs/useful-brain-master-plan.md` §14), `docs/model-selection-report.md` and `docs/history/`.

| Record | Decision |
|---|---|
| [0001](0001-adopt-agent-foundation.md) | Adopt the Useful-Build agent foundation (root guides, docs layout, CI gates) |
| [0002](0002-adopt-ui-base.md) | Build the UI on `Useful-Build/ui-base`, with Useful Brain's look as app overrides |
| [0003](0003-web-app-only.md) | The web app is the only product: the macOS app and the Phase 0 spike are removed |
| [0004](0004-shadcn-ai-elements-desktop-playwright.md) | Every component on shadcn (through ui-base) or AI Elements copied in as source, without the `ai` package; desktop only from 1024px (amended by 0027); Playwright screenshots and axe as the visual proof |
| [0005](0005-deploy-from-ci.md) | Deploy from CI, never from a laptop, with a shared preview environment for fleets (never turned on; no new fleets since 0021) |
| [0006](0006-github-connector-token-storage.md) | The GitHub connector's fine-grained token is stored envelope-encrypted in D1; only Ingestion can decrypt it (accepted) |
| [0007](0007-coordinate-from-roadmap-themes.md) | Work is coordinated from the Roadmap's `theme` issues, not the execution tracker (built as separate PRs since 0021) |
| [0008](0008-gemini-on-vertex-through-ai-gateway.md) | The answer model can run as Gemini 3.8 Flash on Vertex AI through AI Gateway with Wasim's own Vertex key (BYOK, no Unified Billing), chosen by `CHAT_BACKEND`; off everywhere since 2026-12-13 (staging ran it briefly, then moved back to DeepSeek after the Brightwell eval) |
| [0009](0009-images-scans-and-spreadsheets.md) | Uploads take images, scanned PDFs, XLSX and CSV: Mistral Small 3.1 on Workers AI reads images and scanned pages (measured best), spreadsheets become row records parsed in the Worker, and the zip ratio cap moves to each entry read |
| [0010](0010-promote-guard-on-brightwell.md) | The promote guard runs the 120 Brightwell questions, cross-document questions need every document, and the recall floor is 0.85 (the measured 0.872 minus the 0.02 margin Northwind had); since 0029 beside checks that fit any documents, and not on a company's own install |
| [0011](0011-streamdown-markdown.md) | Answers, evidence passages and the document reader are drawn as Markdown by Streamdown, set up as the in-house agent runs it, with our own components; chips and highlights sit at offsets of the raw text |
| [0012](0012-staging-sign-in-without-access.md) | Staging has no Cloudflare Access: the app's own sign-in is the only wall, guarded in the web Worker by Turnstile and a per-IP limit; new passwords need 12 characters; no two-factor |
| [0013](0013-turn-events-over-sse.md) | Live turn progress streams over SSE from the conversation Durable Object's stored steps; the WebSocket fan-out, `/stream`, `/lock` and `/unlock` are gone (#251) |
| [0014](0014-agents-pick-their-models.md) | The agent picks its workers and reviewers, model and effort, within the limits in `REVIEW.md` §2 (reviewers since 0021: fixed by lane) |
| [0015](0015-checked-paragraphs-early.md) | With Brain's `EARLY_PARAGRAPHS=on`, a paragraph shows as soon as it passes the finished answer's checks and nothing later can change it; the run makes no search after it, and the finished answer starts with exactly what was shown (#260) |
| [0016](0016-a-cut-table-brings-its-next-chunk.md) | A search hit that stops inside a table brings the chunks the table runs on into (at most four a search, same ACL filter), so an answer never lists half a table as if it were all of it (#209) |
| [0017](0017-google-drive-sync.md) | Google Drive folders sync through a read-only service account whose key only Ingestion holds; every check lists the whole folder, an incomplete listing removes nothing, and a folder may publish by itself when an admin turned that on and every check passed (#353) |
| [0018](0018-a-checked-draft-can-reopen.md) | An upload draft takes changes until it's promoted or discarded: one that was checked goes back to building and is checked again in full; a corrected file can replace one document and keep its readers and dates (#341) |
| [0019](0019-conflicts-on-after-the-held-out-gate.md) | Conflict detection is on for admins: the two-stage detector scored 96.8% precision and 100% recall on the held-out set, above the approved 80% floor; it warns and never blocks (#345) |
| [0020](0020-demo-follows-main.md) | The public demo deploys on every merge to `main`, after staging passes and with no reviewer, and reloads its synthetic data when that changed |
| [0021](0021-build-loop-then-ship-loop.md) | Work lands as separate PRs that wait for Wasim's pick, with no fleet branches; reviewers are fixed by lane; one live QA per release, on staging |
| [0022](0022-a-capped-turn-keeps-what-it-found.md) | A turn that runs out of searches keeps its checked paragraphs and says a part is missing, when the question asks three facts and two different paragraphs were found; it counts as answered (#359). Amended for turns with searches left (#475), a failed search (#463), one found paragraph (#551) or a part the coverage pass lists as open (#442) |
| [0023](0023-claude-and-chatgpt-read-access.md) | Claude and ChatGPT can search and read documents as the signed-in person, through a read-only MCP server and OAuth in Brain; off by default, D1 decides whether a connection is live, KV only holds tokens (#446) |
| [0024](0024-a-sum-from-cited-figures.md) | An answer may state a figure no document states, when code works it out from two figures it cites: the model only points at them, the host checks them, does the maths and writes the sentence (#442) |
| [0025](0025-dictation-on-the-persons-computer.md) | Dictation runs on the person's own computer: Cohere Transcribe 2 Nano on ONNX Runtime Web, served from our own bucket to signed-in people, never on the demo; the app's pages are isolated so it gets threads |
| [0026](0026-a-pdf-table-shows-as-its-own-lines.md) | A table that a PDF wrote as bare lines shows in an answer as the document's own lines, never as columns; rows count only in the header's own block, and anything unsure is refused (#570) |
| [0027](0027-phones-for-four-areas.md) | Chat, Library, search and Settings work on phones again, from 390px, with the rail in a sheet behind a menu button; admin pages stay desktop (amends 0004) |
| [0028](0028-a-persons-own-file-in-one-chat.md) | A person can add one file of their own to a chat: only its text is kept, for them alone, until the chat is deleted or 24 hours pass; an answer shows its words beside the company's, never mixed; no verdicts, and off until its own eval passes (#578) |
| [0029](0029-a-go-live-check-for-any-company.md) | Every draft passes checks that fit any documents: who may read every chunk, and real searches for up to 10 titles. On a company's own install they replace the Brightwell questions, and a day has 100 check runs instead of 10 (#630) |
| [0030](0030-install-without-editing-files.md) | A company installs without editing a tracked file: the `production` blocks are generic, its values live in its GitHub Environment, CI fills them in its own checkout, and production deploys only by hand from `main` or a version tag (#630) |
