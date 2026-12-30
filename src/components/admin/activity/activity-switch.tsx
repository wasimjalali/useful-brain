"use client";

import type { ReactNode } from "react";

import { changesHref, ALL_CHANGES, type ActivityViewName } from "@/app/(app)/admin/activity/changes";
import { usePagePick } from "@/components/shell/shell-context";
import { cn } from "@/lib/utils";
import { Segmented } from "@/ui/segmented";

const VIEWS = [
  { value: "questions", label: "Questions" },
  { value: "changes", label: "Admin changes" },
];

/** Activity's two views. The pick shows at once and the view being left dims until the other one is ready. */
export function ActivitySwitch({ view, children }: { view: ActivityViewName; children: ReactNode }) {
  const { shown, leaving, pick } = usePagePick(view, (next) =>
    next === "changes" ? changesHref(ALL_CHANGES) : "/admin/activity",
  );

  return (
    <div className="flex flex-col items-start gap-5">
      <Segmented
        label="Activity view"
        onChange={(next) => pick(next as ActivityViewName)}
        options={VIEWS}
        value={shown}
      />
      <div
        aria-busy={leaving}
        className={cn("w-full transition-opacity duration-(--app-dur-tone)", leaving && "opacity-50")}
      >
        {children}
      </div>
    </div>
  );
}
