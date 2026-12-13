# Useful Brain feature map

Every screen, flow, expected behaviour and the tests that cover it: this index, the open gaps, and one file per area in `docs/features/`. Read the area's file before changing a screen or flow, and update its `Expected:`, `Covered:` or gaps in the same PR for any user-facing change. Name every path in full (no `{a,b}` shorthand).

CI runs the feature map check (`docs/ci.md`): every `Covered:` path exists, no brace shorthand, no line over 1,000 characters, and every area file is linked here. `Covered:` names Vitest (jsdom), workerd and Playwright test files. The visual suite, `e2e/visual.spec.ts`, screenshots every screen in light and dark at 1440px with an axe check on each (decision 0004): it proves the look, not the flows. The flow specs drive the flows on the same model-free demo stack: `e2e/workspace-member-flows.spec.ts` for the member's, `e2e/admin.spec.ts` for the admin's and `e2e/composer.spec.ts` for the composer's sizing. Each area file names its specs in `Covered:`, and the check fails on a spec no area names.

## Areas

- [Shell and navigation](docs/features/shell.md)
- [Chat, answers and the evidence inspector](docs/features/chat.md)
- [Library](docs/features/library.md)
- [Search (Cmd+K)](docs/features/search.md)
- [Settings](docs/features/settings.md)
- [Sign-in, signup and invites](docs/features/auth.md)
- [Admin: Overview](docs/features/admin-overview.md)
- [Admin: Sources and uploads](docs/features/admin-sources.md)
- [Admin: People and View as](docs/features/admin-people.md)
- [Admin: Evals](docs/features/admin-evals.md)
- [Admin: Activity](docs/features/admin-activity.md)
- [Public demo and landing](docs/features/demo.md)

## Gaps

- No write flows in a browser yet: sign-in, upload and promote, approving an action, invites and People changes (role, access, remove) run on the preview after each fleet deploy (#83, PR 6, not built). The demo stack refuses those writes, so `e2e/admin.spec.ts` proves only the refusal.
- The preview isn't live yet: fleet deploys wait on `DEPLOY_ENABLED` and Wasim's live steps (`docs/ci.md`), so live QA has no deployed fleet to run on until then (`VERIFY.md` §5).
- Gemini 3.8 Flash isn't live: every environment still answers on DeepSeek V4.1 Flash until Wasim's setup, a smoke test and the flip PR with its eval run (staging ran it briefly on 2026-12-13, decision 0008) (`docs/runbooks/operations.md`, decision 0008).
- Settings shows a disabled Connect button for connectable connectors that nothing wires up yet (`docs/backlog.md`).
- Search opens a document at its top, not at the matched section: the reader takes no section anchor yet, though Brain returns the section (`docs/backlog.md`).
