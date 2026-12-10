# GitHub connector plan

Date: 2026-12-10. Status: approved (Wasim's yes on #102, 2026-12-10). Theme: issue #85. Fleet branch: `fleet/github-connector`. Revised after the decider review on PR #102 (see "Decider review changes" at the end).

An admin connects one GitHub repository in Settings with a fine-grained personal access token, picks a branch, a path prefix and who may read the files, and syncs. A sync lands the repository's Markdown and text files in a draft generation it opens itself, through the existing upload pipeline, and promotion still needs reconciliation and the ACL guard at 0 leaks. This plan settles the token, what syncs, the ACL, resync and removal, rate limits, live state on approval resume, tool policy, data rules, tests and the PR list. It deviates from the master plan on one point (an encrypted token in D1), recorded in [decision 0006](../decisions/0006-github-connector-token-storage.md).

## 1. What exists today

- `src/lib/connectors/github-tree.ts`: `listGithubTextPaths` refuses a `truncated: true` tree and keeps `.md`, `.markdown` and `.txt` blobs; `staleDocumentIds` and `canDeleteStale` (list and ingest both complete). Tested, wired to nothing. It checks the entry type only, not the mode, so a symlink passes today (fixed in §3).
- `src/lib/connectors/registry.ts`: an in-memory `ConnectorRegistry` (scopes, revoke, per-minute rate limit) seeded with synthetic connectors. Nothing is persisted, so a revoke doesn't survive a request.
- `src/lib/connectors/config-scrub.ts`: stored connector config refuses any secret-looking key; a secret may only be named as a `CONNECTOR_*` Worker secret binding.
- Corpus D1 already has `sources` with kind `github`, and `documents` is unique on `(source_id, path)`. `writeDocumentChunks` (`src/lib/ingest/draft-index.ts`) hard-codes the uploads source.
- The draft pipeline (`workers/ingestion/src/workflow.ts`) is built around `upload_batches` (one ACL per batch) and `upload_files` (one document each): per-file workflow instances index and embed, `claimFinalize` (`src/lib/store/draft-state.ts`) waits until every file is terminal, `aclParityProbe` checks every ready file against its batch ACL, and `decideChecks` fails an upload draft that added nothing (`NOTHING_ADDED`). `createUploadBatch` (`src/lib/store/uploads.ts`) inserts a batch only while the generation is `draft` or `indexing`; `draftAcceptsWrites` (`src/lib/store/drafts.ts`) also allows `reconciling`.
- `ensureOpenDraft` returns `{ draft, created }`, and the draft records its `base_generation_id`. `claimDiscard` fails the generation, closes the draft and fails unfinished files in one batch.
- Queue messages carry `{ jobId, idempotencyKey }` only and the workflow instance id is the idempotency key (`src/lib/ingest/workflow-id.ts`), so a redelivery resumes the same instance.
- Approval resume (`workers/brain/src/approval-resume.ts`) rechecks the approval binding and policy and guards the side effect with one SQL `EXISTS` (`STILL_APPROVED_RESUME`) on every statement of one `db.batch`. It never checks connector state (backlog). A blocked batch throws and the queue retries it.
- Settings (`src/components/settings/settings-mapper.ts`) always lists GitHub as `connectable`, so the dialog shows a disabled Connect button (backlog).
- Ingestion and Brain run with `global_fetch_strictly_public`. Ingestion binds only corpus D1, R2, Vectorize, AI, its queue consumer and its own workflow; Brain binds both D1 databases and the queue producers, and runs scheduled maintenance every 5 minutes.

## 2. Token

**Choice (Wasim, 2026-12-10):** each operator creates a fine-grained personal access token. No GitHub App, no OAuth app, no classic token.

**Permissions.** Repository access: "Only select repositories", the one repository. Repository permissions: **Contents: Read-only**. GitHub adds **Metadata: Read-only** to every fine-grained token on its own. Nothing else: no write permission, no organization or account permission. The connector calls only these endpoints, all covered by those two ([permissions required for fine-grained tokens](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens)):

| Call | Purpose | Permission |
|---|---|---|
| `GET /repos/{owner}/{repo}` | The repository exists and the token can see it; default branch | Metadata: read |
| `GET /repos/{owner}/{repo}/branches/{branch}` | Pin the commit SHA for this sync | Contents: read |
| `GET /repos/{owner}/{repo}/git/trees/{commit_sha}?recursive=1` | List every path once | Contents: read |
| `GET /repos/{owner}/{repo}/git/blobs/{sha}` with `Accept: application/vnd.github.raw+json` | Fetch one file by its immutable blob SHA | Contents: read |

GitHub's API can't tell us which permissions a token holds, so the plan can't prove the token is read-only. The client makes that moot for us: it sends only `GET` to those four path shapes on `https://api.github.com`, with `redirect: "manual"` (a redirect, such as a renamed repository, is an error, not a hop). The allowlist is checked against the parsed `URL` of the final request (`host` and `pathname`), not the template, so a value that URL parsing collapses can't produce a fifth shape. The setup copy tells the operator to grant Contents: Read-only and nothing more, and to pick an expiry (GitHub defaults to 30 days and allows up to 366 or none, subject to organization policy, per [managing your personal access tokens](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)). An organization that requires approval keeps the token `pending`, and it can read only public resources until approved; the connect check then fails with a plain message.

**Entry.** Settings, Connectors, GitHub, Connect opens a form: `owner/repo`, branch (blank means the default branch), path prefix, readers and the token (a password field, never echoed back or prefilled). The web Worker's server action forwards it to Brain `POST /admin/connectors/github`, which is admin-only and enforced in Brain (`requireAdmin`, added to the admin route loops in `workers/brain/test/admin-whoami.test.ts`). The action never logs the form, and its error path returns a fixed message, never the request body. Brain validates the shape:

- The token must start with `github_pat_` (a classic `ghp_` token is refused, since it can't be scoped to one repository) and stay within a length and charset bound.
- Owner, repository and branch must match strict patterns, and no `/`-separated segment may be `.` or `..` (URL encoding doesn't neutralise them, and URL parsing collapses them). The values are then URL-encoded.
- Every SHA the client takes from a response body (the commit SHA and each blob SHA) must be 40 or 64 lowercase hex characters before it goes into a URL or an R2 key.

Brain then makes the first two calls above with a 10-second deadline. Responses are classified as in §5 Rate limits. A rejected token or an unreadable repository becomes one message ("This token can't read that repository"), a 404 on the branch becomes "That branch doesn't exist", a rate limit becomes "GitHub is rate limiting this token. Try again later.", and nothing is stored. Only then does Brain encrypt and store.

**Storage (envelope encryption).** Per token, Brain generates a random AES-256-GCM data key, encrypts the token with it and wraps the data key with RSA-OAEP-256 under the connector public key. The AES-GCM additional data is the connector id plus the key id, so a ciphertext copied onto another row fails to decrypt. The row keeps `token_ciphertext`, `token_iv`, `token_wrapped_key` and `token_key_id`; the plaintext and the data key never leave the request. All crypto is Web Crypto (`crypto.subtle`); no new package.

- **Where each half lives.** Only Ingestion holds the private key, as the Worker secret `CONNECTOR_TOKEN_PRIVATE_KEY` (a JWK). Brain gets only the public JWK as the plain var `CONNECTOR_TOKEN_PUBLIC_KEY`. Brain runs the model loop and handles user input, so it can store a token but never read one back.
- **Key validation.** Brain's public key sits in a committed config of a public repository, so Brain refuses to encrypt (and the connect route returns `KEY_UNAVAILABLE`) when the JWK carries any private member (`d`, `p`, `q`, `dp`, `dq`, `qi`), isn't `kty: "RSA"` or has a modulus under 3072 bits. Ingestion checks the same shape rules on its side.
- **Key id.** The key id is the [RFC 7638](https://www.rfc-editor.org/rfc/rfc7638) thumbprint of the public key: SHA-256 over the `e`, `kty` and `n` members in that order with no whitespace, base64url-encoded. Brain computes it from its public JWK and Ingestion from the same three members of its private JWK, so the two can't disagree and there's no separate key id var.
- **Import.** Brain imports the public key with `wrapKey` usage only. Ingestion imports the private key with `extractable: false` and `unwrapKey` usage only, and unwraps the data key as a non-extractable AES-GCM key with `decrypt` usage only ([`importKey`](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/importKey); RSA-OAEP `importKey`, `wrapKey` and `unwrapKey` are supported in [Workers Web Crypto](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/)).
- **Wrangler.** `secrets` is a non-inheritable key ([Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/)), so `secrets.required` goes in the top level and in every `env` block of `workers/ingestion/wrangler.jsonc`, and a deploy without the key fails. Once `secrets` is defined, local dev loads only the keys it lists (or keys that override a `vars` entry), so each block also lists the Ingestion values that aren't in `vars` today: `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`, in every block whose `IDENTITY_MODE` is `access`. Ingestion also reads the optional Vectorize inventory secrets (`VECTORIZE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`). A deploy fails on any missing required secret, so only the local blocks (top level and `development`) list those two, which keeps them loading from `.dev.vars` (PR 2 correction). `src/lib/cf/wrangler-config.test.ts` asserts all of it.
- **Runbook.** `docs/runbooks/operations.md` says how to generate the pair (RSA-OAEP, SHA-256, 3072 bits or more), that the private JWK goes only into `wrangler secret put CONNECTOR_TOKEN_PRIVATE_KEY` on Ingestion, and that only the public members (`kty`, `n`, `e`) go into Brain's config.

**Rotation.**
- Token: Settings, Replace token runs the same checks and overwrites the four columns in one conditional update (`WHERE id = ? AND revision = ?`, which bumps `revision`). The copy says the old token stays usable until the operator deletes it on GitHub.
- Key: generate a new key pair, set the new private key secret on Ingestion and the new public key var on Brain. The thumbprint changes with the key, so rows under the old key id fail closed (below) and show "Replace the token" until the operator does. One operator with one connector makes re-entry cheaper than a rewrap job.

**Revocation and fail-closed.**
- Disconnect in Settings sets `status = 'revoked'`, `revoked_at` and NULLs all four token columns in one statement. That removes the token from the live database only: D1 Time Travel is always on and can restore the database to any minute of the last 30 days on Workers Paid (7 on Free) ([Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)), and the private key still exists. So Disconnect and Replace token both tell the operator the old token is only dead once it's deleted on GitHub. A table `CHECK` makes a revoked row with a ciphertext, or a connected row without one, impossible.
- Every sync step re-reads its sync row and the connector row in the same step. A sync no longer `queued` or `running`, a revoked row, a missing ciphertext, an unknown key id or a missing or invalid private key stops the sync with `SYNC_CLOSED`, `CONNECTOR_REVOKED` or `KEY_UNAVAILABLE` as a `NonRetryableError`, before any GitHub call.
- A 401 from GitHub (revoked or expired token), a 404 on the repository (GitHub answers 404 for a resource the token can no longer see) or a 403 that isn't a rate limit (§5) sets the connector to `needs_token`, fails the sync with `TOKEN_REJECTED` and deletes nothing. Settings shows "Replace the token". A 404 on the branch fails the sync with `BRANCH_NOT_FOUND` and leaves the connector `connected`.
- Decrypted tokens live only inside the step that uses them. A step's return value is persisted workflow state, so no step ever returns a token, a header or a raw GitHub error body.

## 3. What syncs

- **Scope:** one repository per deployment in v1, one branch, one required path prefix (blank means the repository root, which the form warns about). Changing the branch or prefix is an edit followed by a sync.
- **Edit lock:** Brain refuses edits to the repository, branch, prefix or readers (409, "Wait for the running sync to finish") while a sync of the connector is `queued` or `running`. Disconnect and Replace token are always allowed: Disconnect stops the sync at its next step, and the steps decrypt whatever token the row holds then.
- **Snapshot:** Brain copies the repository, branch, prefix and ACL onto the `connector_syncs` row when it accepts the sync request, and the workflow reads only that snapshot. Each sync then pins the branch's commit SHA, lists the tree at that SHA and fetches blobs by SHA, so one sync is one immutable source version even if someone pushes or edits the connector mid-sync.
- **File types:** `.md`, `.markdown`, `.txt` (the existing `listGithubTextPaths`), through the same parser as uploads (`extractUploadText`). No PDF or DOCX from GitHub in v1, no submodules, no symlinks, no Git LFS pointers (a pointer is tiny text and would sync as its pointer; the setup copy says LFS isn't supported). Only `type: "blob"` entries with mode `100644` or `100755` are kept; Git lists a symlink as a blob with mode `120000`, so the mode check is what skips it.
- **Budgets:**
  - The tree response is read through a bounded stream capped at 8 MiB. GitHub caps a recursive tree at 100,000 entries and 7 MB and sets `truncated` beyond that ([trees](https://docs.github.com/en/rest/git/trees)); a truncated tree fails the sync with `TREE_TRUNCATED` and suggests a narrower prefix.
  - At most 500 matching files and 25 MiB of matching bytes per sync, from the tree's `size` fields, checked before any blob is fetched. Over either cap the sync fails with `SYNC_TOO_LARGE`. It never syncs a subset. `size` is optional in GitHub's schema, so a matching blob without a numeric `size` fails the listing with `LISTING_INVALID` instead of counting as 0.
  - A file over 1 MiB (the master plan's raw external response budget) or with a path over 512 bytes is listed but not fetched: it gets a failed `upload_files` row with `FILE_TOO_LARGE`. Blobs are also read through a 1 MiB bounded stream, so a body larger than its listed size fails the same way. What happens to its previous version is in §5 Removal.
  - Every GitHub call has a 10-second deadline. Every sync has a `deadline_at` 2 hours after Brain accepts it, and rate-limit waits count toward it (§5). A step that starts after `deadline_at` fails the sync with `TIMED_OUT`. Brain's scheduled maintenance is the backstop for an instance that dies without recording a status (§5).
- **How files become documents.** Each sync is one `upload_batches` row carrying the snapshot ACL and the connector's source, and each changed file is one `upload_files` row, so finalize, the ACL probe, the Sources view and the draft checks treat synced files exactly like uploads. A sync writes only into a draft it opens itself:
  1. Brain `POST /admin/connectors/github/sync` (admin only, with a client idempotency key) refuses with `DRAFT_BUSY` when a draft is open, otherwise writes a `connector_syncs` row (`queued`, with the snapshot and `deadline_at`) and publishes `{ jobId: syncId, idempotencyKey: syncId }`. The row records the publish like `upload_batches.job_enqueued_at`, and Brain's scheduled maintenance republishes a lost one before its deadline.
  2. The Ingestion workflow's `loadJob` resolves the id to a new `sync` job. Step `list`: re-read the rows, fail with `DRAFT_BUSY` if any draft is open, decrypt, resolve the commit, list the tree, filter by prefix, type and mode, apply the budgets and diff against the **active** generation's catalog. The step's output records the active generation id it diffed against. A file is unchanged when the active catalog has its document with the same blob SHA (`metadata.source_sha`) and the same ACL as the snapshot.
  3. Nothing changed and nothing to remove: the sync ends `no_changes` and no draft is opened.
  4. Otherwise step `open`: if the active generation is no longer the recorded one, fail with `BASE_CHANGED` before opening anything. Then `ensureOpenDraft` (kind `upload`). If `created` is false, fail with `DRAFT_BUSY` and write nothing ("Promote or discard the current draft first"). If `created` is true but the draft's `base_generation_id` isn't the recorded id (a promotion landed in between), still create the draft's job instance so the draft isn't orphaned, then fail with `BASE_CHANGED` and write nothing ("The knowledge base changed during the sync. Sync again."); that draft ends like any draft that added nothing. Otherwise link the sync to the draft in one `db.batch`, each statement conditional on the generation still being `draft` or `indexing` (the guard `createUploadBatch` uses):
     - `UPDATE connector_syncs SET generation_id = ?, status = 'running' WHERE id = ? AND status = 'queued' AND <generation still draft or indexing>`
     - `INSERT INTO upload_batches ... SELECT ... WHERE EXISTS (the sync is running on this generation) AND <generation still draft or indexing>` (batch id derived from the sync id).

     Zero rows changed is `DRAFT_BUSY` with nothing written; a re-run that finds its own sync `running` on this draft with its batch present is success. Only after the batch commits does the step create the draft's job instance through `INGESTION_WORKFLOW.create({ id: generationId })` (an already-exists error is success, and maintenance republishes it too). Uploads may still join the sync's draft.
  5. Steps `fetch-<n>`, 10 files each and one request at a time: fetch the blob, put it in R2 at `connectors/<connectorId>/<blobSha>` (content-addressed, so a re-run writes the same key), insert the `upload_files` row with `ON CONFLICT(id) DO NOTHING`, conditional on the sync still `running` and the generation still `draft` or `indexing` (a discard or the reaper wins cleanly), then create the file's workflow instance. The file id is a hash of the sync id and path, so it fits the 100-character instance id pattern. Those file instances run the existing `runFileJob` unchanged, apart from passing the connector's source id, the repository path and `metadata.source_sha` into `writeDocumentChunks`.
  6. Wait (bounded `step.sleep` polling, as `waitForBase` does) until base copy is done and every file of the batch is terminal. If any file failed with a transient code, fail the sync and its draft (below). Otherwise remove stale documents (§5), mark the sync `succeeded` (`WHERE status = 'running'`) and call `finalizeDraft`.
- **Draft finalization:** `claimFinalize` gains one condition: no `connector_syncs` row for this draft is `running`. Linking in step 4 and `claimFinalize` are each one D1 batch guarded on the generation state, so exactly one wins: either the sync links first and finalize waits for it, or finalize moves the draft to `reconciling` first and the sync writes nothing.
- **A failed sync:** before it wrote anything (token, listing, caps, `DRAFT_BUSY`, `BASE_CHANGED`, rate limits during listing), the draft is untouched. After it linked to its draft, any failure fails the sync and the draft (`failDraft` with the sync's code), as a failed cleanup does today. That includes a transient per-file failure (fetch error, index unavailable), so the draft never finalizes with a mix of commits. The admin discards and syncs again. That's blunt but simple, and it never promotes half a sync.
- **Document identity:** `document_id` is derived from the connector's source id and the repository path, so a resync replaces the same document. `documents.path` is `owner/repo/path`. The catalog's `file_name` is the path, so citations name the file.
- Synced text is untrusted data like any upload: retrieved, bounded and framed by the existing retrieval and grounding code, never followed as instructions.

## 4. ACL

- **Which group.** The admin picks the readers at connect time with the same vocabulary as uploads (`readersToAcl`: everyone, departments or roles, with `admin` never a read grant and no `private` scope). The form preselects Departments: engineering, since a repository is usually engineering material, but the admin must confirm. Every file of that connector gets that ACL. GitHub's own repository permissions aren't mirrored; the copy says the readers chosen here decide who sees the files in Useful Brain.
- **Change.** Editing the readers takes effect only after the next sync is promoted, and the copy says so. Because the unchanged-file test includes the ACL, a reader change re-ingests every file under the new ACL, and stale-ACL documents can't survive.
- **Before promotion.**
  - Synced files are `upload_files` rows of a batch carrying the snapshot ACL, so `aclParityProbe` already checks each one: the stored chunk ACL must equal the selection, and the retrieval SQL predicate and the `canAccessChunk` oracle must agree for every probe principal.
  - PR 5 adds a source consistency check to `finish-checks`: every document in the draft from a connector source must carry the ACL snapshot on that draft's sync row. It runs only when the draft has a sync of that source, so an upload-only draft keeps base ACLs untouched. That covers files skipped as unchanged and files copied from the base. A mismatch counts as an `ACL_LEAK`.
  - A partial unique index on `upload_batches (generation_id, source_id) WHERE source_id IS NOT NULL` allows one sync batch per connector per draft, so `uploadedAclDocuments` can't return a document under two ACLs.
  - The retrieval and ACL guard over the locked Northwind questions runs as today. Promotion stays as it is: reconciliation passed and 0 leaks.
- `decideChecks` counts documents removed by a sync as changes, so a sync that only deletes doesn't fail with `NOTHING_ADDED`.

## 5. Resync, removal and rate limits

- **Resync:** manual only in v1 (Settings, Sync now). One queued or running sync per connector, enforced by a partial unique index on `connector_syncs (connector_id) WHERE status IN ('queued', 'running')`.
- **Removal:** a document is stale when its source is the connector, it's in the draft (copied from the base) and its path isn't in this sync's listing (a changed prefix makes the old folder stale too). Stale documents are removed with `removeDocumentFromDraft`, 20 per step, only when `canDeleteStale` holds: the listing was complete (not truncated, within the caps) and every listed file ended `ready` or failed with a permanent per-file code (`FILE_TOO_LARGE`, `UNSUPPORTED`). Any other outcome has already failed the sync (§3). An empty listing removes everything under the prefix only if the tree really had no matching file, never on an error.
- **A file that fails permanently** keeps its previous version in the draft only when that version's stored ACL equals the snapshot ACL. Otherwise its previous version is removed from the draft in the same removal steps, so a reader change can't leave an old-ACL copy that fails every later draft's check. A file emptied on GitHub (`EMPTY_FILE`, `NO_TEXT`) is treated like a deletion: its previous version is removed whatever its ACL.
- **No draft for nothing.** A too-large file alone opens no draft unless its previous version must go (old ACL), and a sync whose fetched files all failed permanently and that removes nothing ends `no_changes` and discards its draft in one batch, but only while the draft holds no other batch. Without this, one oversize or empty file would open a draft on every sync that fails `NOTHING_ADDED` and holds `DRAFT_BUSY` until an admin discards it.
- **Disconnect** stops syncing and removes the token from the live database (§2). Documents already promoted stay in the active generation until an admin removes them through a draft.
- **Dead instances (reaper).** Brain's scheduled maintenance moves any `queued` or `running` sync past its `deadline_at` to `failed` with `TIMED_OUT` (`WHERE id = ? AND status IN ('queued', 'running')`), and fails its draft with the same code when the sync had linked one. So a workflow instance that dies without recording a status (its failure step exhausts its retries, or an operator terminates it) can't hold the connector's unique index or block a draft's finalize for good.
- **Discard.** `claimDiscard` gains one statement in its batch: every `running` sync of the draft moves to `failed` with `DISCARDED`. Discard then always recovers a draft a sync linked to.
- **Idempotency keys:**

| Unit | Key | Repeat behaviour |
|---|---|---|
| Connect, replace token | `revision` compare-and-set | A stale replay changes nothing and returns the current state |
| Sync request | Client idempotency key, unique on `connector_syncs` | A replay returns the same sync and only republishes a lost job |
| Queue message | `{ jobId: syncId, idempotencyKey: syncId }` | The instance id is the sync id; a redelivery resumes it |
| Link to the draft | Batch id derived from the sync id, conditional batch | A re-run that finds its own sync running with its batch is success |
| Draft job, file jobs | Instance id = generation id, hashed file id | `create` again is "already exists", treated as success |
| Fetch step | Content-addressed R2 key, `ON CONFLICT DO NOTHING` row | A re-run writes the same key and no second row |
| Removal step | `removeDocumentFromDraft` deletes by id | A re-run deletes nothing new |
| Status changes, reaper | Conditional `UPDATE ... WHERE status = <expected>` | A late or repeated step can't move a finished sync |

- **Rate limits.** A fine-grained token gets 5,000 requests an hour. Secondary limits allow at most 100 concurrent requests and 900 points a minute (1 point per `GET`) ([rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)). A full sync costs at most 503 requests, made one at a time.
  - **Classification.** A 429 is always a rate limit; with no `retry-after` or reset it waits a minute, as GitHub's docs say. A 403 is a rate limit only when it has `retry-after`, has `x-ratelimit-remaining: 0` or a bounded read (4 KiB) of its body names a rate limit, as GitHub's secondary-limit message does. The client classifies the body and drops it; it's never stored, logged or returned. Any other 403 is `TOKEN_REJECTED` (§2).
  - Before each fetch step the client reads `x-ratelimit-remaining` from the last response. Below the page size plus a margin of 20, the workflow sleeps (`step.sleep`) until `x-ratelimit-reset`.
  - A rate limit with `retry-after` waits that long. With `x-ratelimit-remaining: 0` it waits until the reset. A secondary limit with neither header waits 60 seconds.
  - **Wait budget.** Waits count toward the sync's 2-hour `deadline_at`. The workflow never starts a wait that would end after `deadline_at`; it fails the sync with `RATE_LIMITED` at once instead. At most 3 waits per sync, then `RATE_LIMITED`. No retry ever runs before the time GitHub gave.
  - The in-memory `ConnectorRegistry` limiter isn't used for sync: GitHub's headers are the real budget.

## 6. Live connector state on approval resume

The backlog item, and the one change here that touches the agent.

- A new operations D1 table, `connector_states (connector_id, status, revoked_at, revoked_by, updated_at)`, is seeded `active` for the connectors durable tools use today: `support-desk` (`create_ticket`), `action-sink` (`action_sink_write`) and `mcp-northwind` (`mcp_create_ticket`). It lives in operations D1 because the resume effect commits there. Putting it in the effect's SQL guard makes the check and the write one transaction, which a cross-database read couldn't give.
- `ToolPolicy` gains a `connector` field. Every non-read tool names its connector or `internal` (`create_draft`), and a test fails if a durable resume tool has neither.
- Resume adds `AND EXISTS (SELECT 1 FROM connector_states WHERE connector_id = ? AND status = 'active')` to `STILL_APPROVED_RESUME` for tools with a connector. Every statement of the resume `db.batch` carries it, so check and effect are one transaction. A missing row fails closed.
- **Failure path in the same batch.** The batch gains three statements conditional on the run still `pending_approval` with its approval `approved`, unexpired and bound to the key, and on the connector **not** being active: the approval moves to `rejected` (the existing value; `approvals.status` has no `denied`, and adding one means a table rebuild), the tool call to `denied` with `redacted_result = 'connector revoked'` and the run to `failed`. One transaction then ends in exactly one of completed or failed. The message is acked and nothing is retried into a later success.
- `/approvals/event` checks the same state, so revoking before approving rejects the approval the same way.
- **Revoking an action connector** is an admin-only Brain route, `POST /admin/connectors/state` with the connector id and `active` or `revoked`, in the admin route loops. It has no Settings button in v1. The same route restores a connector, so a revoke never needs a manual D1 edit. The GitHub connector has no tool, so it needs no row here (§7).

## 7. Tool policy

- v1 adds **no agent tool**. The GitHub connector is a source: it feeds the corpus, and the model reaches its content only through `search_knowledge` and the ACL. The token has no write permission, so it couldn't create an issue anyway.
- Any later GitHub tool (creating an issue, say) needs its own plan and token permission (Issues: write, a Lane 4 change). It would be `external_write`, sequential, behind `beforeToolCall` and the central `policyGateway`, with approval binding normalized arguments and an idempotency key, a durable resume schema, a `connector_states` row and the resume guard above. High-risk tools stay denied.
- The resume guard is atomic only while the effect is a row in operations D1, as every durable tool's effect is today. A tool whose effect is a real external write needs its own design for the gap between the check and the call.

## 8. Data rules and logging

- Synthetic data only. Tests use recorded, synthetic GitHub responses for a made-up Northwind repository. The E2E uses a small public synthetic test repository with no real company data.
- No token anywhere but the four encrypted columns: not in logs, traces, D1 text columns, R2 keys, queue messages, workflow step outputs, tool results, error messages or API responses, and not in the web Worker's logs, errors or responses on its way to Brain. The GitHub client turns any failure into a typed error carrying the status code and a fixed code, never the response body or request headers. Settings reads only `hasToken`, status, repository, branch, prefix, readers and the last sync.
- `writeOperationalLog` gets operation names for connect, sync, reap and disconnect and carries ids, counts and error codes only.
- Stored connector config (`sources.config_json`) still goes through `sanitizeStoredConfig`; the token columns are the one explicit exception, and decision 0006 records why.
- The demo stays model-free and makes no outbound calls: in demo mode Brain reports GitHub as not connectable and the connector routes return 404.

## 9. Test plan (one row per invariant)

| Invariant | Test (lowest layer that catches it) | Where |
|---|---|---|
| Fail closed on missing connector state, key or token | Revoked row, NULL ciphertext, unknown key id, missing or invalid secret, a sync row no longer running: each stops the sync before any `fetch` (the fetch spy sees zero calls) | `workers/ingestion/test/connector-sync.test.ts` |
| Envelope encryption round-trips and binds to its row | Property: encrypt then decrypt returns the token; a ciphertext moved to another row id, or a flipped byte, fails | `src/lib/connectors/token-envelope.test.ts` |
| Keys are validated and ids can't drift | A public JWK with any of `d`, `p`, `q`, `dp`, `dq`, `qi`, a non-RSA key or a modulus under 3072 bits is refused; the thumbprint matches RFC 7638 §3.1's example; Brain's id from the public JWK equals Ingestion's from the private JWK; the imported private key can't be exported | `src/lib/connectors/token-envelope.test.ts` |
| No token in logs, traces, rows, step outputs or responses | Canary `github_pat_` synthetic token through connect, sync, 401, 403, 429 and disconnect, including the web Worker hop (form to server action to Brain); scan console spies, the action's error path and its response, operational logs, every D1 text column, R2 keys, queue bodies, step return values and response bodies | `src/app/settings-actions.test.ts`, `workers/brain/test/connectors.test.ts`, `workers/ingestion/test/connector-sync.test.ts` |
| Only `GET` to the four allowlisted path shapes on `api.github.com`; no redirect followed | Table test over the client: other methods, hosts and paths, a 301 and any owner, repository or branch segment of `.` or `..` are refused; the check runs on the parsed final URL | `src/lib/connectors/github-client.test.ts` |
| Response values are validated before use | Commit and blob SHAs that aren't 40 or 64 lowercase hex fail before any URL or R2 key is built; a blob body over 1 MiB fails `FILE_TOO_LARGE` through the bounded stream | `src/lib/connectors/github-client.test.ts` |
| Responses are classified correctly | Case table: 403 with `retry-after`, with `x-ratelimit-remaining: 0`, with a rate-limit body and with none of them; 429; 401; 404 on the repository and on the branch. Only real rate limits wait; 401, repository 404 and other 403 set `needs_token`; branch 404 is `BRANCH_NOT_FOUND` | `src/lib/connectors/github-client.test.ts`, `workers/ingestion/test/connector-sync.test.ts` |
| Listing keeps only regular text files | Symlink (mode `120000`), submodule and non-text entries skipped; a matching blob without a numeric `size` fails `LISTING_INVALID` | `src/lib/connectors/github-tree.test.ts` |
| Admin routes enforced in Brain | Connect, edit, sync, replace, disconnect and the connector state route added to the admin route loops; a member gets 403 | `workers/brain/test/admin-whoami.test.ts` |
| Edits wait for a running sync | Reader, prefix and repository edits get 409 while a sync is queued or running; Disconnect and Replace token succeed; a connector row changed mid-sync doesn't change what the sync lists or the ACL it writes | `workers/brain/test/connectors.test.ts`, `workers/ingestion/test/connector-sync.test.ts` |
| A sync writes only into a draft it opened | Decider scenarios A to C: a sync while any draft is open fails `DRAFT_BUSY` with nothing written; a promotion between `list` and `open` fails `BASE_CHANGED` with nothing written and the new draft still has its job; uploads can join the sync's draft; a second sync batch for one connector in one draft is refused by the index | `workers/ingestion/test/connector-sync.test.ts` |
| Linking and finalize can't both win | A sync that loses the race to `claimFinalize` writes no batch and no file row (`DRAFT_BUSY`); a sync that wins makes `claimFinalize` refuse until it ends | `workers/ingestion/test/draft-pipeline.test.ts` |
| File rows need a live sync and a building draft | After a discard or a reap, a re-run fetch step inserts no `upload_files` row and creates no file instance | `workers/ingestion/test/connector-sync.test.ts` |
| A dead instance can't block anything for good | A sync left `running` past `deadline_at` with no instance: maintenance fails it `TIMED_OUT` and fails its draft; the next sync is accepted; a race with a late instance step ends in one terminal status | `workers/brain/test/admin-sources.test.ts` (where Brain's scheduled maintenance is tested today) |
| Discard recovers a draft with a running sync | `claimDiscard` moves the draft's running sync to `failed` `DISCARDED` in the same batch | `src/lib/store/generations.test.ts` |
| Partial listing is never deletion | Truncated tree, over the caps, mid-listing error: no removal and no draft change (extends the existing case table) | `src/lib/connectors/github-tree.test.ts`, `workers/ingestion/test/connector-sync.test.ts` |
| Stale removal only after complete list and ingest | Property over random listings and per-file outcomes: removals happen only when `canDeleteStale` holds, and only for this connector's documents | `src/lib/connectors/github-tree.test.ts` |
| A sync never promotes a mix of commits | Any transient per-file failure fails the sync and its draft; a permanent failure keeps the previous version only when its ACL equals the snapshot and the file wasn't emptied, otherwise removes it; nothing to add or remove ends `no_changes` with no open draft | `workers/ingestion/test/connector-sync.test.ts` |
| Queue consumers and workflow steps are idempotent | Redelivered sync message, replayed sync request, re-run link, fetch and removal steps, repeated child `create`: one instance, one batch, one row per file, same R2 key | `workers/ingestion/test/queue.test.ts`, `workers/ingestion/test/connector-sync.test.ts` |
| Synced files get the connector ACL; promotion needs 0 leaks | Synced chunks carry the snapshot ACL; a document that doesn't match the draft's sync snapshot fails `ACL_LEAK`; an upload-only draft skips the check; property: retrieval SQL and the oracle agree for every probe principal over synced documents | `workers/ingestion/test/draft-pipeline.test.ts`, `src/lib/acl/acl-filter.test.ts` |
| Removal-only sync isn't `NOTHING_ADDED` | `decideChecks` case table | `workers/ingestion/test/draft-pipeline.test.ts` |
| Revoked connector denied on resume | Revoke between approval and resume: one batch leaves no effect row, the approval `rejected`, the tool call `denied` and the run `failed`; the message isn't retried; revoke inside the check-to-commit window (injected hook): the SQL guard still blocks it; missing state row denies; restore through the state route resumes later approvals | `workers/brain/test/approval-resume.test.ts`, `workers/brain/test/approval-workflow.test.ts` |
| Every durable tool names its connector | Loop over `DURABLE_RESUME_TOOLS` | `src/lib/agent/agent-loop.test.ts` |
| Rate limits are honoured | Fake responses with `retry-after`, `x-ratelimit-remaining: 0` and a secondary-limit body: the workflow sleeps for the right durations (recorded `step.sleep`, no wall clock), fails `RATE_LIMITED` after 3 waits and fails at once rather than start a wait that ends after `deadline_at` | `workers/ingestion/test/connector-sync.test.ts` |
| Ingestion can't deploy without its key | Every Ingestion Wrangler block declares `secrets.required` with `CONNECTOR_TOKEN_PRIVATE_KEY`, plus `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` where `IDENTITY_MODE` is `access`; Brain's config holds only public JWK members | `src/lib/cf/wrangler-config.test.ts` |
| Demo stays model-free and offline | Demo mode: connector routes 404, Settings not connectable, no outbound binding change | `workers/brain/test/demo-mode.test.ts`, `src/lib/cf/wrangler-config.test.ts` |
| Settings shows Connect only for wired connectors | jsdom: no disabled Connect button; GitHub Connect only when Brain reports it connectable | `src/components/settings/settings-dialog/settings-dialog.test.tsx`, `src/components/settings/settings-mapper.test.ts` |
| Real flow | Connect, sync, draft checks and promote against the synthetic repository | E2E on the preview (PR 7) |

## 10. Settled questions

Settled on 2026-12-10 in the orchestrator's comment on PR #102, under Wasim's approval for that session, all as recommended:

1. **Disconnect and its documents.** Disconnect keeps already-promoted documents; an admin removes them through a draft.
2. **Scheduled sync.** Manual only in v1, since every sync with changes opens a draft that needs a promote.
3. **Default readers.** Preselect Departments: engineering, and the admin confirms.
4. **E2E token and repository.** PR 7 waits for the preview environment (#83). Wasim creates the synthetic test repository and its token when PR 7 starts.
5. **One repository per deployment** in v1 (a partial unique index).

## 11. Build: PRs, lanes and Lane 4 items

Each PR stays at or under 1,500 changed hand-written lines, merges into `fleet/github-connector` and updates the area's `docs/features/` file when it's user-facing. Migration numbers below are the next unused today; the builder takes the next free number at build time.

| # | PR | Lane | Contents |
|---|---|---|---|
| 1 | `docs(plans): GitHub connector plan` | 4 | This plan and decision 0006. |
| 2 | `feat(connectors): persisted connector state and encrypted tokens` | 4 | Corpus migration `0007_connectors.sql` (additive): `connectors`, `connector_syncs` (with the snapshot columns and `deadline_at`), nullable `upload_batches.source_id` and `upload_files.source_path`. The two partial unique indexes. `token-envelope.ts` (Web Crypto, key validation, RFC 7638 key id, non-extractable import). The connector store with compare-and-set and token removal. The `secrets.required` blocks and the public key var in Wrangler config, with their tests. The key-pair runbook in `docs/runbooks/operations.md`. Closes the backlog's envelope-encryption line. |
| 3 | `feat(settings): connect GitHub with a repository and path prefix` | 4 | Brain routes for connect, edit (with the edit lock), replace token and disconnect (admin-only, in the admin loops); the read-only GitHub client with the final-URL allowlist, input and SHA validation and response classification; the connect check (Brain's outbound call); the Settings form, server action and status, with the canary scan on the web Worker hop; Connect hidden for connectors nothing wires (closes that backlog line); `docs/features/settings.md`. No sync route or button yet. |
| 4a | `feat(connectors): GitHub listing, diff and budget logic` | 3 | Pure code in `src/lib/connectors/` with property tests: listing with the mode and `size` checks, the diff against a catalog, the budgets, `canDeleteStale`, the permanent-failure ACL rule and the rate-limit wait planner (classification to wait or fail, wait budget against `deadline_at`). |
| 4b | `feat(ingestion): sync a GitHub repository into the draft` | 4 | The `sync` job in the workflow, wired to 4a: list, `open` with the base check and the atomic link batch, guarded fetch steps, child file instances, stale removal, rate-limit waits, failure handling. `writeDocumentChunks` takes a source id. `claimFinalize` waits for running syncs and `claimDiscard` fails them. Brain's sync request route and Settings, Sync now. Brain maintenance republishes lost sync jobs and reaps dead ones. The Sources view names synced batches. `docs/features/admin-sources.md` and `docs/features/settings.md`. |
| 5 | `feat(acl): ACL mapping and draft checks for synced sources` | 3 | The source consistency check in `finish-checks` against the sync's ACL snapshot, the removal count in `decideChecks` and ACL property and leak tests over synced documents. |
| 6 | `fix(approvals): recheck live connector state on resume` | 3 | Operations migration `0016_connector_states.sql` (additive, seeded), the `connector` field on `ToolPolicy`, the resume guard with the failure path in the same batch, the approval-event check and the admin connector state route (no Settings button). Closes the backlog's resume line. Clearing the matching `AGENTS.md` §6 gap is a rules edit, so it goes in the fleet's rules follow-up (Lane 4), not here. |
| 7 | `test(e2e): connect, sync and promote on the preview` | 2 (needs Lane 4 setup) | The E2E spec against the synthetic repository, `FEATURE_MAP.md` and docs. Depends on #82 and #83. |

PR 2 goes first. PR 3 needs PR 2. PR 4a needs nothing and can run any time. PR 4b needs PRs 2, 3 and 4a. PR 5 needs PR 4b. PR 6 stands alone and can run in parallel with all of them. PR 7 goes last.

**Lane 4 items (one batch for Wasim):**

1. **Auth choice:** a per-operator fine-grained personal access token with Contents: Read-only on one repository, entered in Settings and stored envelope-encrypted in corpus D1. That's a master plan deviation (decision 0006).
2. **New Worker secret:** `CONNECTOR_TOKEN_PRIVATE_KEY` on Ingestion (declared in `secrets.required` in every block, alongside the Access values it already uses), plus one non-secret var on Brain for the public key. Wasim, or the operator, generates the key pair and sets the secret per environment.
3. **Outbound calls to GitHub:** `GET` requests to `https://api.github.com` from Brain (the two connect checks) and Ingestion (sync). No other host.
4. **Additive migrations:** corpus `0007` (PR 2) and operations `0016` (PR 6), applied per environment by the runbook.
5. **The operator's token:** created on GitHub by the operator, never by an agent.

## Ideas not done

- Rewrapping stored tokens on key rotation instead of re-entry, if there's ever more than one connector.
- Per-path ACL rules inside one repository.
- GitHub webhooks for push-triggered sync. That needs a public endpoint and signature verification, which this deployment doesn't have.
- A sync joining an already open draft. That needs a diff against the draft's own catalog after base copy, for both the unchanged test and the stale set.
- A Settings button for action-connector revocation, once there's a reason to revoke one from the UI.

## Decider review changes

The decider review (Fable 5.2) on PR #102 asked for these edits. Where a finding offered a choice, the simpler option that keeps every invariant was taken.

| Finding | Where it's addressed |
|---|---|
| H1 own-draft sync | §3 steps 1, 2 and 4 (`DRAFT_BUSY` on any open draft, `created` and base generation checks, `BASE_CHANGED`); §4 one sync batch per connector per draft and the check against the sync row's ACL snapshot; §9 "A sync writes only into a draft it opened". Choice: own draft only; joining an open draft is in Ideas not done. |
| H2 atomic link | §3 step 4 (one guarded `db.batch`), step 5 (guarded `upload_files` insert), "Draft finalization"; §9 "Linking and finalize can't both win" and "File rows need a live sync". |
| H3 reaper | §3 Budgets (`deadline_at`); §5 "Dead instances (reaper)", "Discard" and "Wait budget" (waits count toward the 2 hours and never cross it); §9 dead instance and discard rows. |
| M1 403 classification | §2 Entry and fail-closed (`TOKEN_REJECTED`, `BRANCH_NOT_FOUND`); §5 Classification; §9 "Responses are classified correctly". |
| M2 key handling | §2 Storage (key validation, RFC 7638 key id, non-extractable import, runbook); decision 0006; §9 key row. |
| M3 honest revocation | §2 Revocation (live database only, Time Travel window, delete on GitHub copy); decision 0006 threat model. |
| M4 `secrets.required` | §2 Storage, Wrangler bullet (every block, plus `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`); §9 Wrangler row. PR 2 found Ingestion does read the optional Vectorize inventory secrets, so the local blocks list them too (§2). |
| M5 validation | §2 permissions and Entry (dot segments, final-URL allowlist, SHA format); §3 File types and Budgets (modes, missing `size`, bounded blob stream); §9 client and listing rows. |
| M6 resume | §6 failure path in the same batch, `rejected`, admin state route with no Settings button (it also restores, so no D1 edit); §7 atomicity scope; §9 resume row. |
| M7 edit lock | §3 Edit lock and Snapshot; §9 "Edits wait for a running sync". |
| M8 per-file failures | §3 step 6 and "A failed sync"; §5 permanent failure ACL rule; §4 reader change copy; §9 "A sync never promotes a mix of commits". |
| M9 PR list | §11: Sync now moves to 4b, PR 4 splits into 4a and 4b, operations `0016` moves to PR 6. |
| M10 web Worker canary | §2 Entry; §8; §9 canary row with `src/app/settings-actions.test.ts`. |
