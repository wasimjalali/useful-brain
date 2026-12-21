"use client";

import { useRouter } from "next/navigation";
import { startTransition, useOptimistic } from "react";

import type { AdminRange } from "@/lib/contracts/admin-metrics";
import { Segmented } from "@/ui/segmented";

const OPTIONS = [
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
];

/** Overview's window: the last 7 or 30 days. It lives in the URL, so a reload or a link keeps it. The pick shows at once. */
export function PeriodControl({ range }: { range: AdminRange }) {
  const router = useRouter();
  const [shown, show] = useOptimistic(range);
  function pick(next: AdminRange) {
    startTransition(() => {
      show(next);
      router.push(next === "30d" ? "/admin/overview?range=30d" : "/admin/overview");
    });
  }
  return (
    <Segmented
      label="Period"
      onChange={(next) => pick(next as AdminRange)}
      options={OPTIONS}
      value={shown}
    />
  );
}
