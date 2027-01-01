# 0005: Deploy from CI, never from a laptop

Date: 2026-12-10. Status: accepted. Decided by Wasim (issue #83). The preview path, never turned on, was removed on 2027-01-01 (#630).

## Context

`AGENTS.md` §6 said deploys run by hand from `docs/runbooks/`, while the global rules say production never deploys from a laptop. The two pulled against each other: every staging or demo deploy meant someone running `wrangler deploy` with account credentials on a Mac, in an order they had to remember (Brain before web), with no record in GitHub of what shipped. There was also no deployed place to test a fleet before it merged, so live QA could only run on staging or the demo after the merge.

Cloudflare's per-branch Worker Previews don't fit a three-Worker app ([Previews: resources and isolation](https://developers.cloudflare.com/workers/previews/resources/)): a service binding in a Preview always calls the deployed Worker, Previews can't consume Queues, a Preview shares the deployed Worker's Workflow instances and Cron Triggers target production. A web Preview would call staging Brain, and Ingestion and approval resume wouldn't run at all.

## Decision

Every deploy runs from GitHub Actions. Nobody runs `wrangler deploy` from a laptop.

- **Preview:** one shared `preview` Wrangler environment for web, Brain and Ingestion, on its own D1 databases, R2 bucket, queues, workflows and Vectorize index, with session identity. A push to a `fleet/**` branch deploys it, then the write-flow E2E specs run against it. Fleets take turns through a concurrency group.
- **Staging:** a push to `main` deploys it.
- **Demo:** a manual job, gated by a GitHub Environment with a required reviewer. (Changed by [0020](0020-demo-follows-main.md): it deploys on every merge, with no reviewer.)
- **Credentials:** a Cloudflare API token scoped to this account's Workers, D1, R2, Queues and Vectorize, stored as a GitHub Environment secret with branch rules, never as a repository secret and never on a laptop.

The plan, with the workflow, rollback and the live steps, is [2026-12-10-e2e-and-ship.md](https://github.com/wasimjalali/useful-brain/blob/c3c4efe17a6dd8f85cd34addeb69640fd1b62d2a/docs/plans/2026-12-10-e2e-and-ship.md) (in git history).

**Cheaper option, not chosen:** let fleet branches deploy to staging and `main` deploy only the demo. No new resources, but staging would stop matching `main` while a fleet is open.

## What follows

- `AGENTS.md` §4 and §6 say deploys run only in CI. The runbooks lose their `wrangler deploy` steps as the deploy and rollback jobs land; until then a deploy waits for CI rather than running by hand.
- The preview is a test environment like staging, not a second operator deployment: it holds synthetic data only and is recreated from the runbook when a dropped fleet leaves its databases ahead of `main`. The master plan's one-resource-set rule (§5) is about operator deployments and is unchanged.
- Each live step (the token, the preview resources, the first deploy of each environment) is still a Lane 4 item for Wasim.
- Phase 7B production deploys are out of scope; they need their own approval (issue #86).

## Amendment, 2026-12-12: one Cloudflare account, no preview deploys

Decided by Wasim (#159). There is one Cloudflare account, and a second account just for the preview isn't wanted. A Cloudflare API token can't be limited to single Workers, D1 databases, queues or Vectorize indexes, so a preview token on the same account could also change or delete staging. Fleet branches run their own workflow code, so the safe answer is that they never get a token at all (#147 item 1).

- **Preview deploys stay off.** `PREVIEW_DEPLOY_ENABLED` stays unset and no `preview` Environment exists, so a `fleet/**` push deploys nothing and reads no secret. The preview workflow path stays in `deploy.yml`, off.
- **One token, reachable only from `main`.** The Cloudflare deploy token lives only in the `staging` Environment, whose deployment branch is `main`. `main` requires a pull request with green `ci` and `pr-gates` and refuses force pushes. There are no repository-level secrets. The `demo` Environment deploys from `main` only, needs Wasim's review and has admin bypass off.
- **Live QA moves to staging.** (Changed by [0021](0021-build-loop-then-ship-loop.md): once per release, no fleets.) A fleet is QA'd on staging right after its PR to `main` merges and the staging deploy passes, with `ops.yml` rollback ready. Staging holds synthetic data only. The write-flow browser specs (#150) target staging through an Access service token.
- **Accepted risk:** a fleet's code reaches staging only through a reviewed merge to `main`, so there's no pre-merge deployed check. Agents act with Wasim's GitHub identity, so the merge gate is the reviews and CI, not a second human.
