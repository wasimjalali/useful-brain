# GitHub connector plan

Date: 2026-12-10. Status: proposed (Lane 4, needs Wasim's yes). Theme: issue #85. Fleet branch: `fleet/github-connector`.

An admin connects one GitHub repository in Settings with a fine-grained personal access token, picks a branch, a path prefix and who may read the files, and syncs. A sync lands the repository's Markdown and text files in the open draft generation through the existing upload pipeline, and promotion still needs reconciliation and the ACL guard at 0 leaks. This plan settles the token, what syncs, the ACL, resync and removal, rate limits, live state on approval resume, tool policy, data rules, tests and the PR list. It deviates from the master plan on one point (an encrypted token in D1), recorded in [decision 0006](../decisions/0006-github-connector-token-storage.md).

## 1. What exists today

- `src/lib/connectors/github-tree.ts`: `listGithubTextPaths` refuses a `truncated: true` tree and keeps `.md`, `.markdown` and `.txt` blobs; `staleDocumentIds` and `canDeleteStale` (list and ingest both complete). Tested, wired to nothing.
- `src/lib/connectors/registry.ts`: an in-memory `ConnectorRegistry` (scopes, revoke, per-minute rate limit) seeded with synthetic connectors. Nothing is persisted, so a revoke doesn't survive a request.
- `src/lib/connectors/config-scrub.ts`: stored connector config refuses any secret-looking key; a secret may only be named as a `CONNECTOR_*` Worker secret binding.
- Corpus D1 already has `sources` with kind `github`, and `documents` is unique on `(source_id, path)`. `writeDocumentChunks` (`src/lib/ingest/draft-index.ts`) hard-codes the uploads source.
- The draft pipeline (`workers/ingestion/src/workflow.ts`) is built around `upload_batches` (one ACL per batch) and `upload_files` (one document each): per-file workflow instances index and embed, `claimFinalize` waits until every file is terminal, `aclParityProbe` checks every ready file against its batch ACL, and `decideChecks` fails an upload draft that added nothing (`NOTHING_ADDED`).
- Queue messages carry `{ jobId, idempotencyKey }` only and the workflow instance id is the idempotency key (`src/lib/ingest/workflow-id.ts`), so a redelivery resumes the same instance.
- Approval resume (`workers/brain/src/approval-resume.ts`) rechecks the approval binding and policy and guards the side effect with one SQL `EXISTS` on the operations database. It never checks connector state (backlog).
- Settings (`src/components/settings/settings-mapper.ts`) always lists GitHub as `connectable`, so the dialog shows a disabled Connect button (backlog).
- Ingestion and Brain run with `global_fetch_strictly_public`. Ingestion binds only corpus D1, R2, Vectorize, AI, its queue consumer and its own workflow; Brain binds both D1 databases and the queue producers.

## 2. Token

**Choice (Wasim, 2026-12-10):** each operator creates a fine-grained personal access token. No GitHub App, no OAuth app, no classic token.

**Permissions.** Repository access: "Only select repositories", the one repository. Repository permissions: **Contents: Read-only**. GitHub adds **Metadata: Read-only** to every fine-grained token on its own. Nothing else: no write permission, no organization or account permission. The connector calls only these endpoints, all covered by those two ([permissions required for fine-grained tokens](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens)):

| Call | Purpose | Permission |
|---|---|---|
| `GET /repos/{owner}/{repo}` | The repository exists and the token can see it; default branch | Metadata: read |
| `GET /repos/{owner}/{repo}/branches/{branch}` | Pin the commit SHA for this sync | Contents: read |
| `GET /repos/{owner}/{repo}/git/trees/{commit_sha}?recursive=1` | List every path once | Contents: read |
| `GET /repos/{owner}/{repo}/git/blobs/{sha}` with `Accept: application/vnd.github.raw+json` | Fetch one file by its immutable blob SHA | Contents: read |

GitHub's API can't tell us which permissions a token holds, so the plan can't prove the token is read-only. The client makes that moot for us: it sends only `GET` to those four path shapes on `https://api.github.com`, with `redirect: "manual"` (a redirect, such as a renamed repository, is an error, not a hop). The setup copy tells the operator to grant Contents: Read-only and nothing more, and to pick an expiry (GitHub defaults to 30 days and allows up to 366 or none, subject to organization policy, per [managing your personal access tokens](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)). An organization that requires approval keeps the token `pending`, and it can read only public resources until approved; the connect check then fails with a plain message.

**Entry.** Settings, Connectors, GitHub, Connect opens a form: `owner/repo`, branch (blank means the default branch), path prefix, readers and the token (a password field, never echoed back or prefilled). The web Worker forwards it to Brain `POST /admin/connectors/github`, which is admin-only and enforced in Brain (`requireAdmin`, added to the admin route loops in `workers/brain/test/admin-whoami.test.ts`). Brain validates the shape: the token must start with `github_pat_` (a classic `ghp_` token is refused, since it can't be scoped to one repository) and stay within a length and charset bound; owner, repo, branch and prefix must match strict patterns and are URL-encoded. Brain then makes the first two calls above with a 10-second deadline. A 401, 403 or 404 becomes one message ("This token can't read that repository or branch") and nothing is stored. Only then does Brain encrypt and store.

**Storage (envelope encryption).** Per token, Brain generates a random AES-256-GCM data key, encrypts the token with it and wraps the data key with RSA-OAEP-256 under the connector public key. The AES-GCM additional data is the connector id plus the key id, so a ciphertext copied onto another row fails to decrypt. The row keeps `token_ciphertext`, `token_iv`, `token_wrapped_key` and `token_key_id`; the plaintext and the data key never leave the request. Only Ingestion holds the private key, as the Worker secret `CONNECTOR_TOKEN_PRIVATE_KEY` (a JWK), declared under `secrets.required` in `workers/ingestion/wrangler.jsonc` so a deploy without it fails. Brain gets the public key and its id as plain vars (`CONNECTOR_TOKEN_PUBLIC_KEY`, `CONNECTOR_TOKEN_KEY_ID`). Brain runs the model loop and handles user input, so it can store a token but never read one back. All crypto is Web Crypto (`crypto.subtle`); no new package.

**Rotation.**
- Token: Settings, Replace token runs the same checks and overwrites the four columns in one conditional update (`WHERE id = ? AND revision = ?`, which bumps `revision`). The operator then deletes the old token on GitHub.
- Key: generate a new key pair with a new key id, set the new private key secret on Ingestion and the new public key vars on Brain. Rows under the old key id fail closed (below) and show "Replace the token" until the operator does. One operator with one connector makes re-entry cheaper than a rewrap job.

**Revocation and fail-closed.**
- Disconnect in Settings sets `status = 'revoked'`, `revoked_at` and NULLs all four token columns in one statement (crypto-shred). A table `CHECK` makes a revoked row with a ciphertext, or a connected row without one, impossible.
- Every sync step that calls GitHub first re-reads the row in the same step. A revoked row, a missing ciphertext, an unknown key id or a missing private key stops the sync with `CONNECTOR_REVOKED` or `KEY_UNAVAILABLE` as a `NonRetryableError`, before any GitHub call.
- A 401 from GitHub (revoked or expired token) or a 404 on the repository (GitHub answers 404 for a resource the token can no longer see) sets the connector to `needs_token`, fails the sync with `TOKEN_REJECTED` and deletes nothing. Settings shows "Replace the token".
- Decrypted tokens live only inside the step that uses them. A step's return value is persisted workflow state, so no step ever returns a token, a header or a raw GitHub error body.

## 3. What syncs

- **Scope:** one repository per deployment in v1, one branch, one required path prefix (blank means the repository root, which the form warns about). Changing the branch or prefix is an edit followed by a sync.
- **Snapshot:** each sync pins the branch's commit SHA, lists the tree at that SHA and fetches blobs by SHA, so one sync is one immutable source version even if someone pushes mid-sync.
- **File types:** `.md`, `.markdown`, `.txt` (the existing `listGithubTextPaths`), through the same parser as uploads (`extractUploadText`). No PDF or DOCX from GitHub in v1, no submodules, no symlinks (non-`blob` entries are skipped), no Git LFS pointers (a pointer is tiny text and would sync as its pointer; the setup copy says LFS isn't supported).
- **Budgets:**
  - The tree response is read through a bounded stream capped at 8 MiB. GitHub caps a recursive tree at 100,000 entries and 7 MB and sets `truncated` beyond that ([trees](https://docs.github.com/en/rest/git/trees)); a truncated tree fails the sync with `TREE_TRUNCATED` and suggests a narrower prefix.
  - At most 500 matching files and 25 MiB of matching bytes per sync, from the tree's `size` fields, checked before any blob is fetched. Over either cap the sync fails with `SYNC_TOO_LARGE`. It never syncs a subset.
  - A file over 1 MiB (the master plan's raw external response budget) or with a path over 512 bytes is listed but not fetched: it gets a failed `upload_files` row with `FILE_TOO_LARGE`, and its previous version, if any, stays in the draft.
  - Every GitHub call has a 10-second deadline. A sync that hasn't finished within 2 hours fails with `TIMED_OUT`.
- **How files become documents.** Each sync is one `upload_batches` row carrying the connector's ACL and source, and each changed file is one `upload_files` row, so finalize, the ACL probe, the Sources view and the draft checks treat synced files exactly like uploads:
  1. Brain `POST /admin/connectors/github/sync` (admin only, with a client idempotency key) writes a `connector_syncs` row (`queued`) and publishes `{ jobId: syncId, idempotencyKey: syncId }`. The row records the publish like `upload_batches.job_enqueued_at`, and Brain's scheduled maintenance republishes a lost one.
  2. The Ingestion workflow's `loadJob` resolves the id to a new `sync` job. Step `list`: re-read the connector, decrypt, resolve the commit, list the tree, filter by prefix and type, apply the budgets, and diff against the **active** generation's catalog. A file is unchanged when the active catalog has its document with the same blob SHA (`metadata.source_sha`) and the same ACL.
  3. Nothing changed and nothing to remove: the sync ends `no_changes` and no draft is opened.
  4. Otherwise the workflow joins or opens the draft (`ensureOpenDraft`, kind `upload`; a reindex draft or one already past `indexing` fails the sync with `DRAFT_BUSY`, as uploads do). It writes the batch and creates the draft's job instance itself through `INGESTION_WORKFLOW.create({ id: generationId })` (an already-exists error is success, and maintenance republishes it too).
  5. Steps `fetch-<n>`, 10 files each and one request at a time: fetch the blob, put it in R2 at `connectors/<connectorId>/<blobSha>` (content-addressed, so a re-run writes the same key), insert the `upload_files` row (`ON CONFLICT(id) DO NOTHING`, file id derived from sync id and path), then create the file's workflow instance with the file id as its id. Those file instances run the existing `runFileJob` unchanged, apart from passing the connector's source id, the repository path and `metadata.source_sha` into `writeDocumentChunks`.
  6. Wait (bounded `step.sleep` polling, as `waitForBase` does) until base copy is done and every file of the batch is terminal, then remove stale documents (§5), mark the sync `succeeded` and call `finalizeDraft`.
- **Draft finalization:** `claimFinalize` gains one condition: no sync of this draft is still running. Without it a draft whose files all finished could start its checks while the sync is still listing.
- **A failed sync:** before it wrote anything (token, listing, caps, rate limits during listing), the draft is untouched. After it wrote files, the sync fails the draft (`failDraft` with the sync's code), as a failed cleanup does today. The admin discards and syncs again. That's blunt but simple, and it never promotes half a sync.
- **Document identity:** `document_id` is derived from the connector's source id and the repository path, so a resync replaces the same document. `documents.path` is `owner/repo/path`. The catalog's `file_name` is the path, so citations name the file.
- Synced text is untrusted data like any upload: retrieved, bounded and framed by the existing retrieval and grounding code, never followed as instructions.

## 4. ACL

- **Which group.** The admin picks the readers at connect time with the same vocabulary as uploads (`readersToAcl`: everyone, departments or roles, with `admin` never a read grant and no `private` scope). The form preselects Departments: engineering, since a repository is usually engineering material, but the admin must confirm. Every file of that connector gets that ACL. GitHub's own repository permissions aren't mirrored; the copy says the readers chosen here decide who sees the files in Useful Brain.
- **Change.** Editing the readers takes effect at the next sync. Because the unchanged-file test includes the ACL, a reader change re-ingests every file under the new ACL, and stale-ACL documents can't survive.
- **Before promotion.**
  - Synced files are `upload_files` rows of a batch carrying the connector ACL, so `aclParityProbe` already checks each one: the stored chunk ACL must equal the selection, and the retrieval SQL predicate and the `canAccessChunk` oracle must agree for every probe principal.
  - PR 5 adds a source consistency check to `finish-checks`: every document in the draft from a connector source must carry the ACL of that source's latest batch in the draft. That covers files skipped as unchanged and files copied from the base. A mismatch counts as an `ACL_LEAK`.
  - The retrieval and ACL guard over the locked Northwind questions runs as today. Promotion stays as it is: reconciliation passed and 0 leaks.
- `decideChecks` counts documents removed by a sync as changes, so a sync that only deletes doesn't fail with `NOTHING_ADDED`.

## 5. Resync, removal and rate limits

- **Resync:** manual only in v1 (Settings, Sync now). One running sync per connector, enforced by a partial unique index. An hourly schedule is an open question (§10), because each sync with changes opens a draft that an admin must promote.
- **Removal:** a document is stale when its source is the connector, it's in the draft (copied from the base) and its path isn't in this sync's listing (a changed prefix makes the old folder stale too). Stale documents are removed with `removeDocumentFromDraft`, 20 per step, only when `canDeleteStale` holds: the listing was complete (not truncated, within the caps) and every listed file ended `ready` or failed with a permanent per-file code (`FILE_TOO_LARGE`, `UNSUPPORTED`). A transient failure (fetch error, index unavailable) blocks every removal in that sync. An empty listing removes everything under the prefix only if the tree really had no matching file, never on an error.
- **Disconnect** stops syncing and shreds the token. Documents already promoted stay in the active generation until an admin removes them through a draft; whether Disconnect should offer "remove its documents" is an open question (§10).
- **Idempotency keys:**

| Unit | Key | Repeat behaviour |
|---|---|---|
| Connect, replace token | `revision` compare-and-set | A stale replay changes nothing and returns the current state |
| Sync request | Client idempotency key, unique on `connector_syncs` | A replay returns the same sync and only republishes a lost job |
| Queue message | `{ jobId: syncId, idempotencyKey: syncId }` | The instance id is the sync id; a redelivery resumes it |
| Draft job, file jobs | Instance id = generation id, file id | `create` again is "already exists", treated as success |
| Fetch step | Content-addressed R2 key, `ON CONFLICT DO NOTHING` row | A re-run writes the same key and no second row |
| Removal step | `removeDocumentFromDraft` deletes by id | A re-run deletes nothing new |
| Status changes | Conditional `UPDATE ... WHERE status = <expected>` | A late or repeated step can't move a finished sync |

- **Rate limits.** A fine-grained token gets 5,000 requests an hour. Secondary limits allow at most 100 concurrent requests and 900 points a minute (1 point per `GET`) ([rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)). A full sync costs at most 503 requests, made one at a time.
  - Before each fetch step the client reads `x-ratelimit-remaining` from the last response. Below the page size plus a margin of 20, the workflow sleeps (`step.sleep`) until `x-ratelimit-reset`.
  - A 403 or 429 with `retry-after` waits that long. With `x-ratelimit-remaining: 0` it waits until the reset. Otherwise it waits 60 seconds.
  - At most 3 waits of up to 1 hour each, then the sync fails with `RATE_LIMITED`. No retry ever runs before the time GitHub gave.
  - The in-memory `ConnectorRegistry` limiter isn't used for sync: GitHub's headers are the real budget.

## 6. Live connector state on approval resume

The backlog item, and the one change here that touches the agent.

- A new operations D1 table, `connector_states (connector_id, status, revoked_at, revoked_by, updated_at)`, is seeded `active` for the connectors durable tools use today: `support-desk` (`create_ticket`), `action-sink` (`action_sink_write`) and `mcp-northwind` (`mcp_create_ticket`). It lives in operations D1 because the resume effect commits there. Putting it in the effect's SQL guard makes the check and the write one atomic statement, which a cross-database read couldn't give.
- `ToolPolicy` gains a `connector` field. Every non-read tool names its connector or `internal` (`create_draft`), and a test fails if a durable resume tool has neither.
- Resume adds `AND EXISTS (SELECT 1 FROM connector_states WHERE connector_id = ? AND status = 'active')` to `STILL_APPROVED_RESUME` for tools with a connector. A missing row fails closed. When the guard blocks the effect because of the connector, the run fails with `connector_revoked`, the approval is marked denied and the message is acked. It's never retried into a later success.
- `/approvals/event` checks the same state, so revoking before approving also denies.
- Disconnect for an action connector (in PR 6) sets its row to `revoked`. The GitHub connector has no tool, so it needs no row here (§7).

## 7. Tool policy

- v1 adds **no agent tool**. The GitHub connector is a source: it feeds the corpus, and the model reaches its content only through `search_knowledge` and the ACL. The token has no write permission, so it couldn't create an issue anyway.
- Any later GitHub tool (creating an issue, say) needs its own plan and token permission (Issues: write, a Lane 4 change). It would be `external_write`, sequential, behind `beforeToolCall` and the central `policyGateway`, with approval binding normalized arguments and an idempotency key, a durable resume schema, a `connector_states` row and the resume guard above. High-risk tools stay denied.

## 8. Data rules and logging

- Synthetic data only. Tests use recorded, synthetic GitHub responses for a made-up Northwind repository. The E2E uses a small public synthetic test repository with no real company data.
- No token anywhere but the four encrypted columns: not in logs, traces, D1 text columns, R2 keys, queue messages, workflow step outputs, tool results, error messages or API responses. The GitHub client turns any failure into a typed error carrying the status code and a fixed code, never the response body or request headers. Settings reads only `hasToken`, status, repository, branch, prefix, readers and the last sync.
- `writeOperationalLog` gets operation names for connect, sync and disconnect and carries ids, counts and error codes only.
- Stored connector config (`sources.config_json`) still goes through `sanitizeStoredConfig`; the token columns are the one explicit exception, and decision 0006 records why.
- The demo stays model-free and makes no outbound calls: in demo mode Brain reports GitHub as not connectable and the connector routes return 404.

## 9. Test plan (one row per invariant)

| Invariant | Test (lowest layer that catches it) | Where |
|---|---|---|
| Fail closed on missing connector state, key or token | Revoked row, NULL ciphertext, unknown key id, missing secret: each stops the sync before any `fetch` (the fetch spy sees zero calls) | `workers/ingestion/test/connector-sync.test.ts` |
| Envelope encryption round-trips and binds to its row | Property: encrypt then decrypt returns the token; a ciphertext moved to another row id, or a flipped byte, fails | `src/lib/connectors/token-envelope.test.ts` |
| No token in logs, traces, rows, step outputs or responses | Canary `github_pat_` synthetic token through connect, sync, 401, 429 and disconnect; scan console spies, operational logs, every D1 text column, R2 keys, queue bodies, step return values and response bodies | `workers/brain/test/connectors.test.ts`, `workers/ingestion/test/connector-sync.test.ts` |
| Only `GET` to the four allowlisted path shapes on `api.github.com`; no redirect followed | Table test over the client: other methods, hosts, paths and a 301 are refused | `src/lib/connectors/github-client.test.ts` |
| Admin routes enforced in Brain | Connect, sync, replace and disconnect added to the admin route loops; a member gets 403 | `workers/brain/test/admin-whoami.test.ts` |
| Partial listing is never deletion | Truncated tree, over the caps, mid-listing error: no removal and no draft change (extends the existing case table) | `src/lib/connectors/github-tree.test.ts`, `workers/ingestion/test/connector-sync.test.ts` |
| Stale removal only after complete list and ingest | Property over random listings and per-file outcomes: removals happen only when `canDeleteStale` holds, and only for this connector's documents | `src/lib/connectors/github-tree.test.ts` |
| Queue consumers and workflow steps are idempotent | Redelivered sync message, replayed sync request, re-run fetch and removal steps, repeated child `create`: one instance, one row per file, same R2 key | `workers/ingestion/test/queue.test.ts`, `workers/ingestion/test/connector-sync.test.ts` |
| Draft doesn't finalize while a sync runs | `claimFinalize` refuses while a sync of the draft is running; succeeds after | `workers/ingestion/test/draft-pipeline.test.ts` |
| Synced files get the connector ACL; promotion needs 0 leaks | Synced chunks carry the connector ACL; a planted drift fails `ACL_LEAK`; property: retrieval SQL and the oracle agree for every probe principal over synced documents | `workers/ingestion/test/draft-pipeline.test.ts`, `src/lib/acl/acl-filter.test.ts` |
| Removal-only sync isn't `NOTHING_ADDED` | `decideChecks` case table | `workers/ingestion/test/draft-pipeline.test.ts` |
| Revoked connector denied on resume | Revoke between approval and resume: no effect row, run failed `connector_revoked`; revoke inside the check-to-commit window (injected hook): the SQL guard still blocks it; missing state row denies | `workers/brain/test/approval-resume.test.ts`, `workers/brain/test/approval-workflow.test.ts` |
| Every durable tool names its connector | Loop over `DURABLE_RESUME_TOOLS` | `src/lib/agent/agent-loop.test.ts` |
| Rate limits are honoured | Fake responses with `retry-after`, `x-ratelimit-remaining: 0` and neither: the workflow sleeps for the right durations (recorded `step.sleep`, no wall clock) and fails `RATE_LIMITED` after 3 waits | `workers/ingestion/test/connector-sync.test.ts` |
| Demo stays model-free and offline | Demo mode: connector routes 404, Settings not connectable, no outbound binding change | `workers/brain/test/demo-mode.test.ts`, `src/lib/cf/wrangler-config.test.ts` |
| Settings shows Connect only for wired connectors | jsdom: no disabled Connect button; GitHub Connect only when Brain reports it connectable | `src/components/settings/settings-dialog/settings-dialog.test.tsx`, `src/components/settings/settings-mapper.test.ts` |
| Real flow | Connect, sync, draft checks and promote against the synthetic repository | E2E on the preview (PR 7) |

## 10. Open questions for Wasim

1. **Disconnect and its documents.** Recommendation: Disconnect stops syncing and shreds the token, and promoted documents stay until an admin removes them through a draft. The alternative is a "Disconnect and remove its documents" choice that opens a removal draft. That's more work (PR 4 gains a removal-only sync) and isn't needed for #85.
2. **Scheduled sync.** The master plan's pilot profile assumes hourly connector sync. Recommendation: manual only in v1, since every sync with changes opens a draft that needs a promote. A schedule can follow once auto-promotion is decided, which it isn't.
3. **Default readers.** Recommendation: preselect Departments: engineering and require the admin to confirm. The alternative is no preselection.
4. **E2E token and repository.** PR 7 needs a small public synthetic repository and a fine-grained token for it on the preview's Ingestion and Brain, plus PR previews (#83) and Playwright (#82). Who creates the repository and token, and should PR 7 wait for #82 and #83 or land as a workerd flow test first?
5. **One repository per deployment.** Recommendation: one in v1 (a partial unique index). Several repositories means a list UI and per-connector ACLs, so it belongs in a later plan.

## 11. Build: PRs, lanes and Lane 4 items

Each PR stays at or under 1,500 changed hand-written lines, merges into `fleet/github-connector` and updates the area's `docs/features/` file when it's user-facing. Migration numbers below are the next unused today; the builder takes the next free number at build time.

| # | PR | Lane | Contents |
|---|---|---|---|
| 1 | `docs(plans): GitHub connector plan` | 4 | This plan and decision 0006. |
| 2 | `feat(connectors): persisted connector state and encrypted tokens` | 4 | Corpus migration `0007_connectors.sql` (additive): `connectors`, `connector_syncs`, nullable `upload_batches.source_id` and `upload_files.source_path`. Operations migration `0016_connector_states.sql` (additive, seeded). `token-envelope.ts` (Web Crypto), the connector store with compare-and-set and crypto-shred, the `secrets.required` entry and public key vars in Wrangler config, and the key-pair runbook in `docs/runbooks/operations.md`. Closes the backlog's envelope-encryption line. |
| 3 | `feat(settings): connect GitHub with a repository and path prefix` | 4 | Brain routes for connect, replace token, sync request and disconnect (admin-only, in the admin loops); the read-only GitHub client and the connect check (Brain's outbound call); the Settings form and status; Connect hidden for connectors nothing wires (closes that backlog line); `docs/features/settings.md`. |
| 4 | `feat(ingestion): sync a GitHub repository into the draft` | 4 | The `sync` job in the workflow: list, budgets, diff, join the draft, fetch steps, child file instances, stale removal, rate-limit waits, failure handling. `writeDocumentChunks` takes a source id. `claimFinalize` waits for running syncs. Maintenance republishes lost sync jobs. The Sources view names synced batches. `docs/features/admin-sources.md`. |
| 5 | `feat(acl): ACL mapping and draft checks for synced sources` | 3 | The source consistency check in `finish-checks`, the removal count in `decideChecks`, and ACL property and leak tests over synced documents. |
| 6 | `fix(approvals): recheck live connector state on resume` | 3 | The `connector` field on `ToolPolicy`, the resume guard, the approval-event check and Disconnect for action connectors. Closes the backlog's resume line. Clearing the matching `AGENTS.md` §6 gap is a rules edit, so it goes in the fleet's rules follow-up (Lane 4), not here. |
| 7 | `test(e2e): connect, sync and promote on the preview` | 2 (needs Lane 4 setup) | The E2E spec against the synthetic repository, `FEATURE_MAP.md` and docs. Depends on #82 and #83. |

PR 2 goes first. PRs 3 and 6 depend only on PR 2 and can run in parallel. PR 4 needs PRs 2 and 3. PR 5 needs PR 4. PR 7 goes last.

**Lane 4 items (one batch for Wasim):**

1. **Auth choice:** a per-operator fine-grained personal access token with Contents: Read-only on one repository, entered in Settings and stored envelope-encrypted in corpus D1. That's a master plan deviation (decision 0006).
2. **New Worker secret:** `CONNECTOR_TOKEN_PRIVATE_KEY` on Ingestion (declared in `secrets.required`), plus two non-secret vars on Brain for the public key and its id. Wasim, or the operator, generates the key pair and sets the secret per environment.
3. **Outbound calls to GitHub:** `GET` requests to `https://api.github.com` from Brain (the two connect checks) and Ingestion (sync). No other host.
4. **Additive migrations:** corpus `0007` and operations `0016`, applied per environment by the runbook.
5. **The operator's token:** created on GitHub by the operator, never by an agent.

## Ideas not done

- Rewrapping stored tokens on key rotation instead of re-entry, if there's ever more than one connector.
- Per-path ACL rules inside one repository.
- GitHub webhooks for push-triggered sync. That needs a public endpoint and signature verification, which this deployment doesn't have.
