"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";

import { changesHref, ALL_CHANGES, type ActivityViewName } from "@/app/(app)/admin/activity/changes";
import { cn } from "@/lib/utils";
import { Segmented } from "@/ui/segmented";

const VIEWS = [
  { value: "questions", label: "Questions" },
  { value: "changes", label: "Admin changes" },
];

/** Activity's two views. The pick shows at once and the view being left dims until the other one is ready. */
export function ActivitySwitch({ view, children }: { view: ActivityViewName; children: ReactNode }) {
  const router = useRouter();
  const [target, setTarget] = useState(view);
  const [pending, startTransition] = useTransition();

  function open(next: ActivityViewName) {
    setTarget(next);
    startTransition(() => router.push(next === "changes" ? changesHref(ALL_CHANGES) : "/admin/activity"));
  }

  return (
    <div className="flex flex-col items-start gap-5">
      <Segmented
        label="Activity view"
        onChange={(next) => open(next as ActivityViewName)}
        options={VIEWS}
        value={pending ? target : view}
      />
      <div
        aria-busy={pending}
        className={cn("w-full transition-opacity duration-(--app-dur-tone)", pending && "opacity-50")}
      >
        {children}
      </div>
    </div>
  );
}
