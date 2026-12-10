# Admin: Activity

Part of the [feature map](../../FEATURE_MAP.md): read it for the entry format and the open gaps.

Activity: read a question's trace
  Path:     /admin/activity
  Selector: table "Activity" (each row opens with its "Details for ..." button or a click), radio group "Filter by outcome", button "Load more"
  Expected: every question with a redacted step timeline (no evidence text), filters, and denied actions. One row is open at a time.
  Covered:  src/components/admin/activity/activity.test.tsx, src/components/admin/activity/activity-view.test.tsx,
            src/components/admin/activity/trace-timeline.test.tsx, src/app/(app)/admin/activity/mappers.test.ts,
            workers/brain/test/admin-activity.test.ts, e2e/admin.spec.ts
