# Operations runbook (Phase 7A staging)

Local portfolio agent. Synthetic data only. No billing or production cutover.

CI deploys every environment (decision 0005, `docs/ci.md`): it applies the D1 migrations, then deploys Brain, Ingestion and web from one commit. Nobody runs `wrangler deploy` from a laptop. Where a step below says a change ships, it means merging it and letting that deploy run.

## Operator identity

- Local: `IDENTITY_MODE=loopback` on `127.0.0.1` with `LOOPBACK_RUNTIME=true`. A signed-in session cookie, if present, wins over the loopback operator.
- Staging: `IDENTITY_MODE=session` behind Cloudflare Access (below). Never enable loopback on a deployed URL.
- Email/password accounts live in operations D1 (`auth_users`, `auth_sessions`). Cookie name is `usefulbrain.session`.
- Signup is gated by `SIGNUP_CODE` (a Brain secret the deploy sets from the Environment's `SIGNUP_CODE`). Requests must carry the matching `signupCode`; when the secret is unset, signup is closed entirely. The code lives in the password manager, not in the repo.
- Admin on staging: sign up with the signup code, then grant the role once with `wrangler d1 execute useful-brain-operations-staging --remote --env staging -c workers/brain/wrangler.jsonc --command "INSERT INTO roles (principal_id, role) SELECT id, 'admin' FROM principals WHERE subject = '<email>'"`. After that, admins invite everyone else from People.
- Cloudflare Access JWT is optional demonstration code, not a launch gate.

## Staging surfaces

- Web: `https://brain-app.usefulbuild.com`, the `useful-brain-staging` Worker's custom domain (`routes` in `wrangler.jsonc`, so every CI deploy keeps it). `workers.dev` is off, so the host is the only way in.
- Cloudflare Access: the self-hosted application `useful-brain-staging` on that host allows only the emails in its policy (one-time PIN login). A second application, `useful-brain-staging-health`, bypasses Access for `/api/health` alone, so the deploy's health check reaches it. Access is the outer gate; the app's own session sign-in still runs behind it.
- Health: `GET /api/health` (web) and Brain `/health`
- Brain/Ingestion: `workers_dev: false`
- Corpus D1: `useful-brain-corpus-staging`
- Operations D1: `useful-brain-operations-staging`
- Vectorize: `useful-brain-staging-bge-m3` 1024 cosine (embedder `@cf/baai/bge-m3`)
- R2: `useful-brain-sources-staging` (`eu`)
- Approval workflow: `useful-brain-approval-staging`

## Daily checks

1. `GET /api/health` returns 200.
2. Confirm `RESOURCES_PROVISIONED=true` only on staging.
3. Confirm no real company objects in R2.
4. Record gross Cloudflare spend before credits. Idle should stay at the existing Workers Paid minimum.

## Vectorize inventory secrets (Ingestion worker)

Draft reconciliation lists the whole Vectorize index through the REST API when these two secrets are set, so it can find orphan vectors. Without them it stays binding-only (`getByIds` on the ledger) and records `inventory_checked = 0`. Create an API token with the Account > Vectorize > Read permission only. Values live in the password manager and the GitHub Environment, never in the repo.

Staging and the preview: add the token as the `VECTORIZE_API_TOKEN` secret in the target's GitHub Environment, next to its `CLOUDFLARE_ACCOUNT_ID`. The next CI deploy uploads both to Ingestion together, or neither (`docs/ci.md`).

What the config already gives staging: `VECTORIZE_INDEX_NAME` is `useful-brain-staging-bge-m3`, the same index Ingestion's staging block binds, and corpus migration `0006_draft_inventory.sql` is in `migrations/corpus/`, which CI applies before every deploy. So the check is on for staging from the first CI deploy that runs with `VECTORIZE_API_TOKEN` in the `staging` Environment. Until then it records `inventory_checked = 0`. Confirm it once with the verify step below.

Local dev: put `VECTORIZE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in `workers/ingestion/.dev.vars` (gitignored). The index name is the plain var `VECTORIZE_INDEX_NAME` in `workers/ingestion/wrangler.jsonc`, kept equal to each environment's Vectorize `index_name` by a test. Run `npm run db:local` so the local corpus database has migration 0006.

Behavior to know:

- The two secrets switch the feature on. With neither set, reconciliation is binding-only, whatever `VECTORIZE_INDEX_NAME` says (it is a plain var in every environment). With both set it lists the index. With only one secret, or both and no index name, reconciliation fails closed (not reconciled, reason "inventory partly configured") and the worker logs the missing setting names.
- An orphan in the draft's own namespace (a vector in the index with no D1 row) fails the draft after the retries run out. Orphans in other namespaces are counted only.
- More than 2,000 unknown vectors (ids in the index with no D1 row) is retried while the check is pending, since purge deletes may still be landing. If it persists, the final attempt fails closed with a reason naming the count, because the rest could hide an in-draft orphan. The draft then ends as `RECONCILIATION_FAILED` and has no re-check route. Clean up the index, then start a new upload or draft.
- A 429 from the API is waited out only when `Retry-After` is a whole number of seconds, 60 or less, with at most 5 retries per page and 60 seconds of waiting in total. A date form, a larger number or no header fails the attempt and the step retries.
- One listing has a 240 second deadline, waits and in-flight requests included, with a 100 millisecond gap between pages of up to 1,000 ids. At roughly half a second per request the listing alone fits an index of about 100,000 vectors (the planned envelope, about 100 pages, around one minute). The whole reconcile step shares one 5 minute timeout: the ledger `getByIds` fetches, the listing and the orphan resolution all run inside it. A full-envelope reindex draft may therefore only finish on the final attempt, and short pages or a slow API make that more likely. On the deadline the attempt fails and the step retries; on the final attempt the draft fails closed.
- Orphan counts are written to `draft_checks` (`inventory_checked`, `orphan_vectors`, `orphan_vectors_in_draft`) and are not shown in the admin UI. Read them with `wrangler d1 execute` against the corpus database. `inventory_checked = 0` means the check ran binding-only.

Verify after setting the secrets: upload one file on staging, let the draft finish, and confirm its `draft_checks` row has `inventory_checked = 1`. The live API's all-namespace listing and `totalCount` semantics are unverified until this runs once. If it fails closed with a "list is incomplete" or "more ids than totalCount" error, the count semantics differ from the docs and the check needs adjusting.

## Connector token key pair (Ingestion and Brain)

The GitHub connector token is stored envelope-encrypted in corpus D1 ([decision 0006](../decisions/0006-github-connector-token-storage.md)). Brain encrypts with the public key; only Ingestion holds the private key and can decrypt. Use one key pair per environment.

1. CI applies corpus migration `0007_connectors.sql` (additive) before the deploy, so there's nothing to run.
2. Generate an RSA-OAEP key pair (SHA-256, 3072 bits or more) and send the private JWK straight into the Ingestion secret. It never touches disk, the repo or a chat. Only the public members (`kty`, `n`, `e`) go to `connector-public-key.json`:

   ```bash
   node --input-type=module -e '
   import { writeFileSync } from "node:fs";
   const { publicKey, privateKey } = await crypto.subtle.generateKey(
     { name: "RSA-OAEP", modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
     true, ["wrapKey", "unwrapKey"]);
   const pub = await crypto.subtle.exportKey("jwk", publicKey);
   writeFileSync("connector-public-key.json", JSON.stringify({ kty: pub.kty, n: pub.n, e: pub.e }));
   process.stdout.write(JSON.stringify(await crypto.subtle.exportKey("jwk", privateKey)));
   ' | npx wrangler secret put CONNECTOR_TOKEN_PRIVATE_KEY -c workers/ingestion/wrangler.jsonc --env staging
   ```

3. Put the contents of `connector-public-key.json` (a JSON string, quotes escaped) into `CONNECTOR_TOKEN_PUBLIC_KEY` in that environment's `vars` in `workers/brain/wrangler.jsonc`, through a PR. It's public, so it's committed. `src/lib/cf/wrangler-config.test.ts` refuses anything but `kty`, `n` and `e`, a non-RSA key or a modulus under 3072 bits. Then delete the file.
4. Merge the PR. CI deploys Brain and Ingestion from that commit; the private key is already on Ingestion, so the order doesn't matter.

Behavior to know:

- Every Ingestion block lists `CONNECTOR_TOKEN_PRIVATE_KEY` under `secrets.required`, so **an Ingestion deploy fails until the secret is set** in that environment. Set it before the first CI deploy of Ingestion in that environment. `wrangler secret put` also deploys a new version of the Worker it targets; it's the one laptop step left, since the deploy workflow doesn't carry this key yet (`docs/backlog.md`). Production also requires `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`, since it runs with `IDENTITY_MODE=access`.
- Once `secrets` is declared, local dev loads only the listed keys from `workers/ingestion/.dev.vars`. The local blocks (top level and `development`) therefore also list `VECTORIZE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`; a missing one only warns. Deployed blocks don't list them, since they're optional there. For local connector work, generate a separate local pair and put the private JWK in `.dev.vars` as `CONNECTOR_TOKEN_PRIVATE_KEY`.
- While `CONNECTOR_TOKEN_PUBLIC_KEY` is empty, Brain can't store a token: connecting fails with `KEY_UNAVAILABLE`.
- The key id is the RFC 7638 thumbprint of the key, computed by both Workers, so there's no key id to set.
- **Rotation:** generate a new pair and repeat steps 2 to 4. Tokens sealed under the old key fail closed (`KEY_UNAVAILABLE`), and Settings asks for the token again.
- **Disconnect** NULLs the stored token, but D1 Time Travel can restore the old row for 30 days (7 on Free) and the private key still exists. A token is only dead once it's deleted on GitHub.

## Moving an environment to a new embedding model or index

Vectors from different embedding models are never mixed. A generation records its embedding model, and draft building re-embeds every chunk unless the base generation used the current model. The retrieval configuration version includes the embedder, so runs before and after the change are distinguishable. Generations from before the switch keep the Qwen label (the migration default). Brain skips the vector channel for a generation whose label differs from the current model (recorded as a degraded vector channel), and promote and rollback refuse such a generation. Staging moved from Qwen3 to BGE-M3 on 2026-10-25.

Preconditions: discard any open draft first (reopening a draft from before the switch fails), and change Brain and Ingestion in one PR so the CI deploy gives both the same index.

1. Create the index with the `acl_group` metadata index (name per `workers/brain/wrangler.jsonc`):

   ```bash
   npx wrangler vectorize create <name> --dimensions=1024 --metric=cosine
   npx wrangler vectorize create-metadata-index <name> --propertyName=acl_group --type=string
   ```

2. Merge a PR that sets the new `index_name` and the matching `VECTORIZE_INDEX_NAME`; CI deploys Brain and Ingestion from it.
3. Reindex, then promote, as the operator: Brain `/knowledge/reindex` and `/knowledge/promote`. Between the deploy and the promote, retrieval is keyword-only: the old active generation is Qwen-labelled, so the vector channel is skipped and traces show it as degraded.
4. Delete the old index only after a promoted generation passes the retrieval and ACL checks.

Development already points at `useful-brain-development-bge-m3`, created on 2026-10-25 with the `acl_group` metadata index and Northwind loaded. On a fresh account, create it the same way:

```bash
npx wrangler vectorize create useful-brain-development-bge-m3 --dimensions=1024 --metric=cosine
npx wrangler vectorize create-metadata-index useful-brain-development-bge-m3 --propertyName=acl_group --type=string
```

Production has no index yet.

## Incidents (fail closed)

- Missing identity, ACL, corpus state, citations, or tool permission: refuse.
- Partial D1/Vectorize write: record and reconcile; do not hide.
- Revoked connector: deny.
- Invalid citation: refuse grounded answer.

## Revoking an action connector

The connectors durable tools write through (`support-desk`, `action-sink`, `mcp-northwind`) have a live state row in operations D1 (migration `0016_connector_states.sql`, which CI applies before each deploy). An admin revokes or restores one with Brain `POST /admin/connectors/state` and `{ "connectorId": "<id>", "status": "revoked" }` (or `"active"`). There's no Settings button. While a connector is revoked, approving one of its actions, or resuming one already approved, rejects the approval, denies the tool call and fails the run. Restoring it only affects later approvals.

## Release modes (synthetic)

- `shadow`: Convex remains the live UI. Cloudflare scores in the background.
- `canary`: Convex remains live. 10% synthetic traffic may exercise Cloudflare.
- `staging_primary`: Cloudflare staging is the synthetic source of truth. Still no real company data.

Phase 7B production-primary is closed.
