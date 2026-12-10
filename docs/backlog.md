# Backlog

The one list of open work that isn't a roadmap theme: deferred review findings, known bugs, flakes and small follow-ups.

- Add a line when a review, test run or live check finds something you don't fix in the same PR: what's wrong, where (file or spec) and where it came from (PR, review, run link).
- Remove the line in the PR that fixes it. Done items don't stay here.
- No hosts, account IDs, emails or secrets.

## Open

- Durable approval resume doesn't recheck live connector revocation; it rechecks policy only (`workers/brain/src/approval-resume.ts`). Needs persisted connector state. From the Phase 7A adversarial review (`docs/history/independent-review-p2-backlog.md`).
- Connector tokens aren't envelope-encrypted yet; normalized tool arguments are stored in clear for exact replay (`tool_calls.normalized_arguments_json`). Later security milestone in the master plan. Same source.
- Loopback `assumePrincipal` tuples are shape-validated but not checked against the principal directory (`src/lib/auth/worker-identity.ts`). Recorded 2026-08 in the execution tracker; recheck before fixing.
- `completeProseCitations` and `markersValidForLedger` still accept section-heading matches; the salvage pass is body-text only (`src/lib/agent/host-grounding.ts`). Same source.
- Post-answer repair and coverage model calls use agent-turn budget slots and their tokens aren't metered (`src/lib/agent/run.ts`). Same source.
- No continuous 120-question live run has finished on a local `wrangler dev`: workerd floods `internal error` under sustained eval load, and the harness resumes from checkpoints. Retry on a fresh worker and find the cause. Same source.
- Direct browser-to-R2 signed upload waits on a scoped R2 credential bootstrap from Wasim; uploads go through the web and Brain Workers today. Same source.
- Settings shows a disabled Connect button for connectable connectors that nothing wires up (`src/components/settings/settings-dialog/settings-dialog.tsx`). Hide it until a connector is wired. From the 2026-10-08 redesign handoff.
- Wasim, if not done yet: create the Vectorize read token, set the two Ingestion secrets and apply corpus migration 0006 on staging so draft reconciliation lists the full index (`docs/runbooks/operations.md`, redesign decision D20).
- Wasim: delete the archived Burooj GitHub repo (blocked on the `delete_repo` token scope). From `docs/history/burooj-migration-ledger.md`.
- `docs/useful-brain-master-plan.md` §13 still says the orchestrator works from the execution tracker, which is now history. Update it in a rules PR with a decision record.
- Search (Cmd+K): cmdk 1.1.1 marks the first row active but leaves the input's `aria-activedescendant` unset until the first arrow key, so a screen reader doesn't hear the preselected row (`src/components/search/search-dialog.tsx`). Fix upstream or in ui-base's `Command`. Found moving search to cmdk (#98, PR 3).
- Decision 0004 says the 1024 to 1199px tier keeps its slide-over rail. Wasim's desktop-only direction for #98 PR 3 docks the rail at every width instead (the evidence sheet stays below 1200px). Update the record in a rules PR.
- `@opennextjs/cloudflare` imports `esbuild` without declaring it, so `opennextjs-cloudflare build` (the e2e stack, `preview:cf`, the demo deploy) only works while npm happens to hoist an esbuild to the top of `node_modules` (wrangler's today). A clean install failed this way before wrangler's bump (CI run 48616004154). Pin `esbuild` as a dev dependency in a Lane 4 PR if it breaks again. Found building the UI suite (#98, PR 1).
- Opening a deleted chat's old address says "You cannot access that resource.", the same as someone else's chat, so a person who deleted it reads it as a permission problem (`src/app/(app)/chat/[id]/page.tsx`, `src/components/shell/workspace-load-error.tsx`). A plain "This chat was deleted or isn't yours" would read true for both without leaking which. `e2e/workspace-member-flows.spec.ts` asserts today's text; update it with the copy. Found writing the member flows (#83, PR 2).
