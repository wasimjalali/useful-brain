# Rollback runbook

Going back to an earlier version of the documents or the app, on staging, the demo or a company's own install (its commands: [updating.md](../updating.md#go-back-to-the-version-before)). Nothing is lost this way. Never use D1 Time Travel for it: that takes back everything people did since, and is only for lost data ([restore.md](restore.md)).

## Corpus

1. In Sources, under Past generations, pick the generation and press Roll back (`POST /admin/generations/:id/rollback`). Only an archived generation that was live before qualifies, and only with no draft open. The 10 that were live last are kept (decision 0034). Older ones are emptied and say they can't be rolled back to. One indexed with another embedding model is refused too, and the message says so: upload the document you miss again.
2. Brain checks a sample of that generation's vectors is still in Vectorize; if they're gone it refuses, and the fix is a re-index.
3. Confirm `corpus_state.active_generation_id` moved to the retained generation, and the `generation.rollback` row in the corpus `admin_audit` table.
4. A failed draft must leave the active pointer unchanged.

Proof: `src/lib/store/generations.test.ts`, `workers/ingestion/test/generations.test.ts` and `workers/brain/test/admin-sources.test.ts`.

## Application

- Convex remains the live UI through shadow and canary.
- To leave staging-primary, set release mode back to `shadow` or `canary`.
- A code bug: prefer a revert PR, which redeploys through the normal CI path.
- Worker rollback: CI runs it, never a laptop. From the Actions tab, run **Ops** with job `rollback`, the target (from `main` for staging and the demo, from `main` or a version tag for production, from the fleet branch for the preview), the version to go back to and a reason. A later merge to `main` deploys staging and the demo again, so a rollback there holds only until then: merge the revert next. Production stays rolled back until someone deploys it. `version` is a version tag or a commit (each deploy's `--tag` is its commit). The job finds that commit's version of each Worker before it changes one, rolls back web, then Brain, then Ingestion, confirms each is live and checks that `/api/health` names the commit. A Worker that's already there is skipped, so a failed run can be run again. One Worker alone: choose it, with a commit or a Worker version ID. Wrangler lists only the 10 newest versions, so an older one needs its ID from the dashboard. Nothing runs until the repository variable `DEPLOY_ENABLED` is `true` (`docs/ci.md`).
- Rollback limits ([Cloudflare docs](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/rollbacks/)): only the 100 most recent versions, versions older than 30 days may be gone, no Durable Object class change between the two versions (Brain has one), and bound resources aren't changed. D1 migrations never roll back: a rolled-back Worker runs on the newer, additive schema.
- Brain's `/config` and Settings change together (#254): roll Brain and web back as a pair across that release. A Brain-only rollback sends old connector rows the new Settings refuses to map, so Settings shows its load error until web follows.
- Rolling Brain back past #425: an eval run made since then stores no `citedSources`, which the older Brain reads, so that run's detail can't open. The Evals list still loads. Read from the code, not run.
- Rolling back past #461: roll web and Brain back together. The newer web reads `scored` and a numeric `hidden`, so with an older Brain the Evals totals are wrong.
- Rolling back past #569: roll web and Brain back together. An older Brain ignores `viewAs` on a document read, so with the newer web an admin in View as would see the title of a document that person can't read.
- Rolling back past #607: roll web and Brain back together. An older Brain sends passage ids and its own document count in Activity's traces again, and the newer web prints them as they are.
- Rolling staging back past its move to `brain-staging.usefulbuild.com` (#630): **never once an install uses `brain-app.usefulbuild.com`.** Wrangler takes a custom domain from another Worker in the account without asking, so a revert, or a re-run of a Deploy run from before the move, would take the install's address: fix forward instead. Before that, use a revert PR, not Ops (a Worker rollback doesn't move the domain, and the older web refuses every sign-in on the new address, since Turnstile's host doesn't match). In order, with no Deploy run going:
  1. Add `brain-app.usefulbuild.com` to staging's Turnstile widget, attach it to `useful-brain-staging` as a custom domain and wait until its `/api/health` answers.
  2. Set the staging Environment's `APP_URL` variable and the `HEALTH_URL_STAGING` repository secret back to it.
  3. Merge the revert PR.
- Rolling Brain back past migration 0029 (files in chats, decision 0028), once an admin has turned them on: the older Brain has no clean-up, so texts outlive their 24 hours. Nobody can reach them. If the rollback lasts, delete the expired rows (`DELETE FROM chat_files WHERE expires_at <= <now in ms>`), or merge the fix and Brain does it within 5 minutes.
- Rolling Brain back past migration 0030 (answers with a file): the older Brain shows such an answer without the file's side, and doesn't say that a file was used. Its quotes still go with the file. A question sent with a file is asked without it, so roll web back too.
- A revert PR for build loop 4 (#555) keeps `0028_request_scope_document.sql`: migrations only go forward, and the check for that stops a deploy with one removed.
- Rolling web back alone past the old-chat sources release (#585): the older web shows a hidden source with a blank name. Roll web and Brain back together.
- Rolling Brain back past migration 0016 of the corpus (old versions are deleted, decision 0034): the older Brain deletes none, so the database grows with every publish again. What was deleted stays deleted. It offers Roll back on such a version too, and the database refuses it with an error. Old chats hide the quotes that came from one.
- Rolling Brain and Ingestion back past decision 0035 (every model through OpenRouter): the older ones run on Workers AI again. They don't know the model's new name, so a library published since is searched by words only until it's indexed again. Roll both back together. It's the only way back to Workers AI: no setting switches to it.
- Do not delete staging D1/R2.

## Data

- Operations D1 conversations, snapshots, agent runs stay; do not truncate as a rollback.
- Do not delete Convex or Burooj.

## Stop

Phase 7B (real data, production resources, Convex/Burooj deletion) requires explicit Wasim approval.
