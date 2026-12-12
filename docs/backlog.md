# Backlog

The one list of open work that isn't a roadmap theme: deferred review findings, known bugs, flakes and small follow-ups.

- Add a line when a review, test run or live check finds something you don't fix in the same PR: what's wrong, where (file or spec) and where it came from (PR, review, run link).
- Remove the line in the PR that fixes it. Done items don't stay here.
- No hosts, account IDs, emails or secrets.

## Open

- Normalized tool arguments are stored in clear for exact replay (`tool_calls.normalized_arguments_json`). Later security milestone in the master plan. From the Phase 7A adversarial review (`docs/history/independent-review-p2-backlog.md`).
- Loopback `assumePrincipal` tuples are shape-validated but not checked against the principal directory (`src/lib/auth/worker-identity.ts`). Recorded 2026-08 in the execution tracker; recheck before fixing.
- `completeProseCitations` and `markersValidForLedger` still accept section-heading matches; the salvage pass is body-text only (`src/lib/agent/host-grounding.ts`). Same source.
- Post-answer repair and coverage model calls use agent-turn budget slots, and their tokens don't count toward the agent's token budget (`src/lib/agent/run.ts`); they are recorded in the answer's usage since #157. Same source.
- No continuous 120-question live run has finished on a local `wrangler dev`: workerd floods `internal error` under sustained eval load, and the harness resumes from checkpoints. Retry on a fresh worker and find the cause. Same source.
- Direct browser-to-R2 signed upload waits on a scoped R2 credential bootstrap from Wasim; uploads go through the web and Brain Workers today. Same source.
- Wasim: add the Vectorize read token as `VECTORIZE_API_TOKEN` in the `staging` GitHub Environment. The config already names staging's index and CI applies corpus migration 0006 before every deploy, so the first CI staging deploy with the token turns the inventory check on; then confirm `inventory_checked = 1` once (`docs/runbooks/operations.md`, redesign decision D20).
- Wasim: delete the archived Burooj GitHub repo (blocked on the `delete_repo` token scope). From `docs/history/burooj-migration-ledger.md`.
- Search (Cmd+K): cmdk 1.1.1 marks the first row active but leaves the input's `aria-activedescendant` unset until the first arrow key, so a screen reader doesn't hear the preselected row (`src/components/search/search-dialog.tsx`). Fix upstream or in ui-base's `Command`. Found moving search to cmdk (#98, PR 3).
- Search (Cmd+K): a document row opens the reader at its top. Brain already returns the matched `section`; the reader (`src/components/chat/`) needs a section anchor to scroll to it. Also, documents match through FTS5's porter stemmer but snippets mark words by prefix, so a stem-only match ("runs" finding "running") shows no mark (`src/lib/search/match.ts`). Found building body-text search (#152).
- Decision 0004 says the 1024 to 1199px tier keeps its slide-over rail. Wasim's desktop-only direction for #98 PR 3 docks the rail at every width instead (the evidence sheet stays below 1200px). Update the record in a rules PR.
- `@opennextjs/cloudflare` imports `esbuild` without declaring it, so `opennextjs-cloudflare build` (the e2e stack, `preview:cf`, the demo deploy) only works while npm happens to hoist an esbuild to the top of `node_modules` (wrangler's today). A clean install failed this way before wrangler's bump (CI run 48616004154). Pin `esbuild` as a dev dependency in a Lane 4 PR if it breaks again. Found building the UI suite (#98, PR 1).
- `deploy.yml` doesn't carry `CONNECTOR_TOKEN_PRIVATE_KEY`, so the runbook still sets it from a laptop with `wrangler secret put`, which also deploys a new Worker version. Add it to the Environment secrets file Ingestion gets, then drop the laptop step from `docs/runbooks/operations.md` and `docs/runbooks/preview.md` (Lane 4). Found writing the #83 docs (PR 8).
- `scripts/check-feature-map.mjs`'s header still says Useful Brain has no E2E specs and needs `--no-e2e`; CI already runs it without the flag. Fix the comment in a Lane 4 PR. Same source.
- Failed turns record no token usage, though their model calls were paid for (`src/lib/brain/execute-turn.ts`, `failTurn`). Store the meter's totals on failure too. Found building #157.
- Overview's System list still reports AI Gateway as "not in the call path" and only Workers AI calls write health events; Gemini calls through the gateway write none (`workers/brain/src/routes/admin-metrics.ts`, `src/lib/models/ai-health-wrap.ts`). Wire both in the `CHAT_BACKEND` flip PR. Same source.
- The README lost its approval-card and document-reader shots: its images now come only from the visual suite, which shoots neither. Add the document reader to `e2e/visual.spec.ts` (it works on the demo stack) and the approval card once the preview specs can reach one. Same source.
- A chat deleted from the rail is only deleted on the server when its Undo toast ends, so closing or reloading the tab within those 7 seconds keeps the chat (`src/components/shell/app-shell.tsx`). Flushing on `pagehide` needs a keepalive request outside server actions. Found building Undo (#158).
- The browser tab title is still the fixed "Useful Brain" (`src/app/layout.tsx` metadata); it could follow the workspace's product name from `GET /workspace` (`src/app/(app)/layout.tsx`, which another PR owns in this fleet). Same source.
- An admin eval run answers its 10 questions with the starting admin's read rights, so an admin with narrower grants scores lower on the same corpus (`src/lib/brain/eval-run.ts`). A fixed eval principal would make runs comparable across admins. Found building eval runs (#155).
- Eval run steps ride the approval-resume queue and its dead-letter queue, so an eval step that exhausts its retries lands in the approvals DLQ (`workers/brain/src/index.ts`). A dedicated eval queue would keep them apart; it's a new binding, so Lane 4. Same source.
