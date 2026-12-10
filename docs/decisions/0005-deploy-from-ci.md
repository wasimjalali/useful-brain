# 0005: Deploy from CI, never from a laptop

Date: 2026-12-10. Status: accepted. Decided by Wasim (issue #83).

## Context

`AGENTS.md` §6 said deploys run by hand from `docs/runbooks/`, while the global rules say production never deploys from a laptop. The two pulled against each other: every staging or demo deploy meant someone running `wrangler deploy` with account credentials on a Mac, in an order they had to remember (Brain before web), with no record in GitHub of what shipped. There was also no deployed place to test a fleet before it merged, so live QA could only run on staging or the demo after the merge.

Cloudflare's per-branch Worker Previews don't fit a three-Worker app ([Previews: resources and isolation](https://developers.cloudflare.com/workers/previews/resources/)): a service binding in a Preview always calls the deployed Worker, Previews can't consume Queues, a Preview shares the deployed Worker's Workflow instances and Cron Triggers target production. A web Preview would call staging Brain, and Ingestion and approval resume wouldn't run at all.

## Decision

Every deploy runs from GitHub Actions. Nobody runs `wrangler deploy` from a laptop.

- **Preview:** one shared `preview` Wrangler environment for web, Brain and Ingestion, on its own D1 databases, R2 bucket, queues, workflows and Vectorize index, with session identity. A push to a `fleet/**` branch deploys it, then the write-flow E2E specs run against it. Fleets take turns through a concurrency group.
- **Staging:** a push to `main` deploys it.
- **Demo:** a manual job, gated by a GitHub Environment with a required reviewer.
- **Credentials:** a Cloudflare API token scoped to this account's Workers, D1, R2, Queues and Vectorize, stored as a GitHub Environment secret with branch rules, never as a repository secret and never on a laptop.

The plan, with the workflow, rollback and the live steps, is [plans/2026-12-10-e2e-and-ship.md](../plans/2026-12-10-e2e-and-ship.md).

**Cheaper option, not chosen:** let fleet branches deploy to staging and `main` deploy only the demo. No new resources, but staging would stop matching `main` while a fleet is open.

## What follows

- `AGENTS.md` §4 and §6 say deploys run only in CI. The runbooks lose their `wrangler deploy` steps as the deploy and rollback jobs land; until then a deploy waits for CI rather than running by hand.
- The preview is a test environment like staging, not a second operator deployment: it holds synthetic data only and is recreated from the runbook when a dropped fleet leaves its databases ahead of `main`. The master plan's one-resource-set rule (§5) is about operator deployments and is unchanged.
- Each live step (the token, the preview resources, the first deploy of each environment) is still a Lane 4 item for Wasim.
- Phase 7B production deploys are out of scope; they need their own approval (issue #86).
