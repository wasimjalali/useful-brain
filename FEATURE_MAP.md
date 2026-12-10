# Useful Brain feature map

Every screen, flow, expected behaviour and the tests that cover it: this index, the open gaps, and one file per area in `docs/features/`. Read the area's file before changing a screen or flow, and update its `Expected:`, `Covered:` or gaps in the same PR for any user-facing change. Name every path in full (no `{a,b}` shorthand).

CI runs the feature map check (`docs/ci.md`): every `Covered:` path exists, no brace shorthand, no line over 1,000 characters, and every area file is linked here. There are no E2E specs yet, so `Covered:` names Vitest (jsdom), workerd and Swift test files.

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
- [macOS app](docs/features/macos.md)

## Gaps

- No Playwright E2E: no flow is proven end to end in a browser against the real Workers. Add it, starting with the ui-base regression suite (`ROADMAP.md`).
- No PR previews: live QA runs on staging or the demo only after a deploy (`VERIFY.md` §5).
- `/design-check` has no test.
- The Mac app's window, menus and webview are checked by hand only; Swift tests cover the server lifecycle.
- Settings shows a disabled Connect button for connectable connectors that nothing wires up yet (`docs/backlog.md`).
