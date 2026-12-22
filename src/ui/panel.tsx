import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export const PANEL_TITLE = "m-0 text-base leading-5 font-semibold text-foreground";

/** A page's answer in one line, the largest text on it: "8 of 10 passed", "Everything is healthy". */
export const HEADLINE = "m-0 text-3xl leading-10 font-semibold tracking-tight text-foreground";

/** A hairline-edged section of an admin page, named by its label. */
export function Panel({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <section
      aria-label={label}
      className={cn(
        "flex min-w-0 flex-col gap-3 rounded-2xl border border-border bg-card px-5 py-4.5 text-card-foreground",
        className,
      )}
    >
      {children}
    </section>
  );
}
