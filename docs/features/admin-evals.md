# Admin: Evals

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Evals: read the latest run
  Path:     /admin/evals
  Selector: failure rows (button with the question id)
  Expected: score by category, retrieval metrics, runs over time and the failures; read-only, with the command to run the suite from the repo.
  Covered:  src/components/admin/evals/evals.test.tsx, src/app/(app)/admin/evals/mappers.test.ts,
            workers/brain/test/admin-evals.test.ts, src/app/eval-actions.test.ts, e2e/admin.spec.ts, e2e/visual.spec.ts
