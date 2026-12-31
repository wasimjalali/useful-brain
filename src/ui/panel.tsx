import Link from "next/link";
import type { ReactNode } from "react";

import { ArrowRightIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

export const PANEL_TITLE = "m-0 text-base leading-5 font-semibold text-foreground";

/** A page's answer in one line, the largest text on it: "8 of 10 passed", "Everything is healthy". */
export const HEADLINE = "m-0 text-3xl leading-10 font-semibold tracking-tight text-foreground";

/** A headline or a small note that leads somewhere: an arrow after the words says so before anyone hovers it. */
export function ArrowLink({ href, small = false, children }: { href: string; small?: boolean; children: ReactNode }) {
  return (
    <Link className={cn("ub-ring group/arrow inline-flex max-w-full items-center rounded-sm", small ? "gap-1 hover:text-foreground" : "gap-2")} href={href}>
      <span className="min-w-0">{children}</span>
      <ArrowRightIcon
        aria-hidden="true"
        className={cn(
          "shrink-0 text-foreground-3 transition-[translate,color] duration-(--app-dur-tone) group-hover/arrow:text-foreground motion-safe:group-hover/arrow:translate-x-0.5 motion-safe:group-active/arrow:translate-x-1",
          small ? "size-3" : "size-5",
        )}
      />
    </Link>
  );
}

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
