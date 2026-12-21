import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export const CARD_TITLE = "m-0 text-base leading-5 font-semibold text-foreground";

/** One of the Evals page's cards: a hairline-edged section named by its label. */
export function EvalsCard({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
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
