# Useful Brain feature map

Every screen, flow, expected behaviour and the tests that cover it: this index, the open gaps, and one file per area in `docs/features/`. Read the area's file before changing a screen or flow, and update its `Expected:`, `Covered:` or gaps in the same PR for any user-facing change. Name every path in full (no `{a,b}` shorthand).

CI runs the feature map check (`docs/ci.md`): every `Covered:` path exists, no brace shorthand, no line over 1,000 characters, and every area file is linked here. `Covered:` names Vitest (jsdom), workerd and Playwright test files. The visual suite, `e2e/visual.spec.ts`, screenshots every screen in light and dark at 1440px with an axe check on each (decision 0004): it proves the look, not the flows. The flow specs drive the flows on the same model-free demo stack: `e2e/workspace-member-flows.spec.ts` for the member's.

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

- No admin E2E flows yet: member flows run in `e2e/workspace-member-flows.spec.ts`, but no admin flow is proven end to end in a browser against the real Workers (#83).
- No PR previews: live QA runs on staging or the demo only after a deploy (`VERIFY.md` §5).
- Settings shows a disabled Connect button for connectable connectors that nothing wires up yet (`docs/backlog.md`).
