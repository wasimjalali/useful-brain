# Admin: Activity

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Activity: read a question's trace
  Path:     /admin/activity
  Selector: table "Activity" (each row opens with its "Details for ..." button or a click), radio group "Filter by outcome" (All, Answered, No evidence, Error) and button "More outcomes" (a menu of the rest), radio group "Filter by feedback", button "Load more"
  Expected: every question of the last 7 days with its date and time in the viewer's time zone, a redacted step timeline (no evidence text), filters, and denied actions. Outcomes are answered, no evidence, invalid citation, skipped search (must_retrieve), approved, denied, expired and error, each with its own filter and count: the common four as chips, the rest under More outcomes, whose button names the picked one and turns ink while it filters. A Feedback column shows the asker's thumbs up or down, with its own filter; each filter's counts follow the other filter.
            A question wraps to two lines, with the full text on hover; on a narrower table the person sits under their question.
            One row is open at a time. The open row is a base Trace: each step's name, headline detail and time on one line; a step with more details opens them below (TraceCollapsible), and a ticket proposal and its approval nest under Write answer, which starts open. The approval step shows the approval's current status (waiting, approved, denied or expired), read when the trace loads. The rewrite step counts the search query's words, not model tokens. With Brain's FIRST_SEARCH=host, a conversation's first question is searched as asked, so its trace has no rewrite step; follow-ups and View as keep the model's search. No activity, or none for the picked filters, is an empty state; the second offers Show all outcomes.
  Covered:  src/components/admin/activity/activity.test.tsx, src/components/admin/activity/activity-view.test.tsx,
            src/components/admin/activity/trace-timeline.test.tsx, src/app/(app)/admin/activity/mappers.test.ts,
            workers/brain/test/admin-activity.test.ts, src/components/admin/admin-table-columns.test.tsx, e2e/admin.spec.ts, e2e/visual.spec.ts
