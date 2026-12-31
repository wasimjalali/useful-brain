# Preview environment runbook

**Off, and not used:** preview deploys never got turned on (decision 0005, 2026-12-12 amendment), and new work has no fleet branches to deploy from (decision 0021). This stays only while the workflows still have the preview path. Live QA runs on staging (`VERIFY.md` §5).

The shared `preview` environment that fleet branches would deploy to from CI (decision 0005). Synthetic data only. Creating or deleting these resources is a Lane 4 step: run it only with Wasim's OK, from the repo root, signed in to the Useful Brain account. `CI=true` keeps Wrangler from prompting or editing the config.

The config binds the preview D1 databases by name, with no `database_id`, so nothing below is copied back into the repo. The deploy workflow applies the migrations and registers the two Workflows (`useful-brain-approval-preview`, `useful-brain-ingestion-preview`) when it deploys.

## Create (once)

```bash
# D1: corpus and operations.
CI=true npx wrangler d1 create useful-brain-corpus-preview --jurisdiction eu
CI=true npx wrangler d1 create useful-brain-operations-preview --jurisdiction eu

# R2: uploaded sources.
CI=true npx wrangler r2 bucket create useful-brain-sources-preview --jurisdiction eu

# Queues: ingestion and approval resume, each with its dead-letter queue.
CI=true npx wrangler queues create useful-brain-ingest-preview
CI=true npx wrangler queues create useful-brain-ingest-dlq-preview
CI=true npx wrangler queues create useful-brain-approval-resume-preview
CI=true npx wrangler queues create useful-brain-approval-resume-dlq-preview

# Vectorize: BGE-M3 (1024, cosine), with the acl_group metadata index before any vector goes in.
CI=true npx wrangler vectorize create useful-brain-preview-bge-m3 --dimensions=1024 --metric=cosine
CI=true npx wrangler vectorize create-metadata-index useful-brain-preview-bge-m3 --propertyName=acl_group --type=string
```

Ingestion's `preview` block requires `CONNECTOR_TOKEN_PRIVATE_KEY`, so its first deploy fails until that secret is set. Generate a separate key pair for the preview and put the private half in the `preview` GitHub Environment, as in [operations.md](operations.md) (Connector token key pair). Brain's `CONNECTOR_TOKEN_PUBLIC_KEY` stays empty until then, which keeps the connector off.

## Check

Each command must succeed; the deploy workflow runs the same checks before it deploys.

```bash
npx wrangler d1 info useful-brain-corpus-preview
npx wrangler d1 info useful-brain-operations-preview
npx wrangler r2 bucket info useful-brain-sources-preview --jurisdiction eu
npx wrangler queues info useful-brain-ingest-preview
npx wrangler queues info useful-brain-ingest-dlq-preview
npx wrangler queues info useful-brain-approval-resume-preview
npx wrangler queues info useful-brain-approval-resume-dlq-preview
npx wrangler vectorize get useful-brain-preview-bge-m3
npx wrangler vectorize list-metadata-index useful-brain-preview-bge-m3
```

## Recreate the databases

When a dropped fleet left the preview databases ahead of `main`, or they're broken. This deletes the preview's synthetic data; the next fleet deploy applies every migration from scratch.

```bash
CI=true npx wrangler d1 delete useful-brain-corpus-preview -y
CI=true npx wrangler d1 delete useful-brain-operations-preview -y
CI=true npx wrangler d1 create useful-brain-corpus-preview --jurisdiction eu
CI=true npx wrangler d1 create useful-brain-operations-preview --jurisdiction eu
```

Vectors in `useful-brain-preview-bge-m3` belong to the deleted corpus. Recreate the index too:

```bash
CI=true npx wrangler vectorize delete useful-brain-preview-bge-m3 --force
CI=true npx wrangler vectorize create useful-brain-preview-bge-m3 --dimensions=1024 --metric=cosine
CI=true npx wrangler vectorize create-metadata-index useful-brain-preview-bge-m3 --propertyName=acl_group --type=string
```

Then re-run the deploy for the fleet branch from the Actions tab.
