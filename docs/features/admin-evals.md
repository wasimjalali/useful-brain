# Admin: Evals

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Evals: run the check and read its runs
  Path:     /admin/evals, /admin/evals?run=<id>
  Selector: button "Run evals", alertdialog "Run evals", table "Eval runs" (each run's Started link opens it), region "Run detail", list "Cases", region "Historical benchmark", region "Remaining failures"
  Expected: Run evals asks first and says it runs 10 questions on the live answer model and the active generation (it spends model usage). A run is background work on the Brain queue, one question per step, never in one request; one run at a time (Brain answers 409 while one runs, and the button is disabled; it's also disabled, still reading "Run evals", when the runs list couldn't load); a run whose worker goes quiet for 15 minutes is interrupted by the scheduled tick or the next start, and a run stops at its next step once its starter is removed or loses admin.
            The page is three cards: Runs ("No eval runs yet" with an icon when empty), Historical benchmark and Remaining failures.
            The runs list shows every admin's runs with status (progress while running), passed, expected source cited, median latency, model and generation, and reloads every 5 seconds while a run is running. A run's detail lists each case with pass or fail, answer type, whether it cited its expected source and why it failed, and what newly fails or newly passes against the completed run before it. Cited sources show only the documents the viewing admin can read; when any are hidden, that case's reason reads "Some cited sources are hidden because you can't read them."
            The frozen Northwind campaign stays below as "Historical benchmark" ("<campaign title>, frozen <date>", the title from Brain's campaign view, with the model as a chip): one bar per benchmark run with its score (the latest in ink), the last run's categories as bars and the four retrieval metrics in a row. "Remaining failures" lists its failures with "N of M", none open by default, and prints no repo command. Members get 403; the demo refuses Run evals with its read-only message.
  Covered:  src/components/admin/evals/evals.test.tsx, src/app/(app)/admin/evals/mappers.test.ts,
            workers/brain/test/admin-evals.test.ts, workers/brain/test/admin-eval-runs.test.ts, workers/brain/test/demo-mode.test.ts,
            src/app/eval-actions.test.ts, e2e/admin.spec.ts, e2e/visual.spec.ts

Gaps: a real run on the preview hasn't been driven yet (it spends model usage; live QA on the fleet). The 10 questions run as the admin who started them, with that admin's read rights.
