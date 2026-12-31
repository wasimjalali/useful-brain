# 0030: A company installs without editing a tracked file

Date: 2026-12-31. Status: accepted with the plan of build loop 6 (#630), Lane 4. Changes decision 0005 (a third deploy target) and who deploys staging.

## Context

Installing meant editing the `staging` block of three Wrangler configs: database ids, the domain, the Turnstile site key, a KV id and a public key. Every update from us then conflicted with those edits. `production` was a placeholder no workflow could deploy, and one secret still had to be set from a laptop.

## Decision

- **The `production` blocks are the generic install.** They match staging's, with the `useful-brain-*-production` names and no id, address or key. The names can't clash: they live in the company's own Cloudflare account. D1 binds by name. A test compares the two blocks, so a binding added to staging reaches production too, and refuses anything that looks like a company's value.
- **A company's values live in its GitHub Environment `production`.** The list is in [ci.md](../ci.md), "A company's own install".
- **CI writes them into its own checkout.** `scripts/production-config.mjs` checks every value, names all the missing ones at once and fills the `production` blocks before the build, so nothing has changed when it stops a deploy. The preflight, migrations and deploy then run the same steps as staging's.
- **Required:** the address, both Turnstile keys and the Cloudflare credentials. **Optional:** GitHub sync (both halves of one key pair, checked to match) and Claude and ChatGPT access (a KV id). Left out, the feature is off.
- **The workflow carries `CONNECTOR_TOKEN_PRIVATE_KEY`** for every target but the demo, so no laptop step is left. Production's Ingestion doesn't list it as required, or a first deploy without GitHub sync would stop halfway.
- **Production deploys only by hand,** from `main` or a `v*` tag, behind the Environment's reviewers when it has any. A push never does. Staging and the demo deploy on a push to `main`, only in `wasimjalali/useful-brain`.
- **Ingestion runs with `IDENTITY_MODE=disabled` in production,** as in staging: it serves no signed-in route, and that mode refuses all of them. Production now refuses loopback the way staging does.
- **The health check compares commits.** `/api/health` names the commit web and Brain run, from the version's own `--tag`, and the deploy passes only when both are the one it shipped. The repository is public, so the commit isn't a secret.
- **A rollback leaves no deployment record** (`deployment: false`). The forward-only check reads the newest record as the last deploy, and a rollback can run from a commit that was never deployed.

## Rejected

- **`wrangler deploy --var` and `--domain`.** `--var` does win over the config and keeps its other vars, but there's no flag for a KV namespace, and the preflight reads the configs. That would leave two ways to pass values, and a preflight that can't see them.
- **A KV binding without an id.** Wrangler then makes a namespace of its own during the deploy, with a permission the token shouldn't need.
- **Asking for database ids.** Wrangler finds a database by its name, and the preflight stops first when it isn't there.
- **A separate workflow for production.** Two deploy paths drift apart.

## What follows

- A copy that ran on the edited `staging` block no longer deploys on a push. It moves to `production`, which is a new, empty set of resources.
- The bucket is bound in the EU jurisdiction, as staging's is. A company that needs another one has to ask for it: that's a config change.
- The first deploy from our own repository stays Wasim's step.
