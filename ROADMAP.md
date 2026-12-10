# Roadmap

Rough themes, in order. Not plans: a theme gets a plan in `docs/plans/` when we pick it up, then a build. Small fixes and bugs live in [docs/backlog.md](docs/backlog.md). When a theme's build lands, mark it Done with its plan and merge PR.

## Now: agent foundation and ui-base

Root guides, docs layout, CI gates (decision [0001](docs/decisions/0001-adopt-agent-foundation.md)) and the move to `Useful-Build/ui-base` (decision [0002](docs/decisions/0002-adopt-ui-base.md)), landing together on `fleet/foundation`.

## Next

- **Playwright E2E.** Start with the ui-base regression suite, then the core flows: ask and cite, refuse, approve, upload and promote, View as. Add the `e2e` job to `ci` and point the feature map check at the specs.
- **PR previews.** Workers Builds previews so each PR gets a URL for live QA before merge.
- **Answer latency.** Complete-answer p95 is 20.4 s against the master plan's 15 s budget (DeepSeek V4.1 Flash, 2026-10-25 battery).

## Later

- **GitHub connector end to end.** The tree logic exists (`src/lib/connectors/github-tree.ts`); wire Connect, sync into a draft and the normal checks. A Google Drive connector only after that, and only with Wasim's yes.
- **Phase 7B: production launch (Lane 4).** Real company data, a production resource set, production traffic and legacy retirement. Needs Wasim's explicit approval and a production data-handling review first.

## Done

- Phases 0 to 7A, the Cloudflare cutover and the October redesign. Records in [docs/history/](docs/history/README.md).
- Embedder switch to BGE-M3 and chat model switch to DeepSeek V4.1 Flash (2026-10-25). Write-ups in `evals/`.
- Model-free public demo (PR #78).
