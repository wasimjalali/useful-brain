# Admin: Overview

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Overview: see the last 7 or 30 days at a glance
  Path:     /admin/overview, /admin/overview?range=30d (admins only)
  Selector: radio group "Period" ("7 days", "30 days"), list "Knowledge base", group "Key numbers" (lists "Main numbers" and "More numbers"), button "Add document" (per unanswered row), button "Open evals", button "Retry" (a failed card)
  Expected: a header for the last 7 or 30 days (rolling, UTC days), picked by Period, which lives in the URL; deltas compare with the 7 or 30 days before. Under it the knowledge base at a glance: the active generation (Live, or None yet), its documents and chunks and its retrieval mode (read from `/admin/sources/summary`, not the whole Sources view). Then four tiles with their trend: questions, answered with citations, no evidence and median answer time, and a quieter line with p95 answer time, errors (failed or unavailable answers), thumbs down (of rated answers) and keyword-only search (of turns whose search ran). Each counts one ask once, by its newest attempt. An unanswered question wraps to two lines, with the full text on hover. Unanswered questions follow the period and use the same newest-attempt rule, so a retry that answered drops the ask; Add document opens Sources' upload dialog with the question shown as context.
            System lists only what Brain checks: the corpus database, the vector index audit (stale after 14 days), index freshness (when the active generation went live, or a newer draft building or failed; a discarded draft isn't a failure), the latest connector sync and Workers AI, plus AI Gateway (Gemini) when the answer model runs through it, from its own calls; the demo shows only the corpus database and index.
            The Evals card shows the newest completed eval run (passed and expected source cited) or an empty state. Each card loads on its own: a failed card shows its error with Retry and the rest render. Members get 403 from Brain. Once an answer in the window recorded its token usage, a Tokens section lists input and output tokens per answer model this week (whatever the period), then today's, in compact counts, and says how many answers have no recorded usage; the payload also carries the daily figures. The scripted demo records none, so it shows no Tokens section. If the token figures can't load, the Tokens section shows "Couldn't load token usage." with Retry like the other cards.
  Covered:  src/components/admin/overview/overview.test.tsx, src/app/(app)/admin/overview/mappers.test.ts,
            src/components/admin/overview/token-usage.test.tsx, src/lib/store/token-usage-metrics.test.ts,
            src/app/(app)/admin/layout.test.tsx, workers/brain/test/admin-overview.test.ts,
            workers/brain/test/admin-health.test.ts, workers/brain/test/admin-unanswered.test.ts, e2e/admin.spec.ts, e2e/visual.spec.ts

Gaps: the KPI deltas compare with the window before only for questions, citations and latency; the newer rates show their counts instead. Retry reloads all cards' data (router refresh), not only the failed card.
