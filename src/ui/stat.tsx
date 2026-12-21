import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { TextTip } from "./tip";

/** A row of figures. The columns fit the width, so a narrow page wraps whole figures, never their text. */
export function StatList({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <dl className={cn("m-0 grid gap-x-6 gap-y-4 [grid-template-columns:repeat(auto-fit,minmax(--spacing(32),1fr))]", className)}>
      {children}
    </dl>
  );
}

/**
 * One figure: its label, its value and an optional line under it (what it was before, what it measures). `hint` is
 * the full text behind a shortened value; `mono` is for ids and scores.
 */
export function Stat({
  label,
  value,
  note,
  hint,
  mono = false,
  tone,
}: {
  label: string;
  value: string;
  note?: string | null;
  hint?: string | null;
  mono?: boolean;
  tone?: "success";
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs leading-4 text-muted-foreground">{label}</dt>
      <TextTip text={hint}>
        <dd
          className={cn(
            "m-0 truncate text-base leading-5 font-medium",
            mono && "font-mono font-normal",
            tone === "success" ? "text-success" : "text-foreground",
          )}
        >
          {value}
        </dd>
      </TextTip>
      {note ? <dd className="m-0 text-xs leading-4 text-foreground-3">{note}</dd> : null}
    </div>
  );
}
