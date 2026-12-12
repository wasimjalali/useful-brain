# Admin: Overview

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Overview: see the week at a glance
  Path:     /admin/overview (admins only)
  Selector: button "Add document"
  Expected: KPIs, unanswered questions, the latest eval run and system health with colored dots; members get 403 from Brain. Once an answer this week recorded its token usage, a Tokens section lists input and output tokens per answer model this week, then today's, in compact counts, and says how many answers have no recorded usage; the payload also carries the daily figures. The scripted demo records none, so it shows no Tokens section.
  Covered:  src/components/admin/overview/overview.test.tsx, src/app/(app)/admin/overview/mappers.test.ts,
            src/components/admin/overview/token-usage.test.tsx, src/lib/store/token-usage-metrics.test.ts,
            src/app/(app)/admin/layout.test.tsx, workers/brain/test/admin-overview.test.ts,
            workers/brain/test/admin-health.test.ts, workers/brain/test/admin-unanswered.test.ts, e2e/admin.spec.ts, e2e/visual.spec.ts
