import Link from "next/link";
import type { ReactNode } from "react";

import { ArrowRightIcon } from "@/components/icons";

/** A list's title over its hairline, with an optional note or link at the right edge. */
export function SectionHeader({ title, right }: { title: string; right?: ReactNode }) {
  return (
    <div className="flex items-baseline gap-2.5 border-b border-border pb-2.5">
      <h2 className="m-0 text-base leading-5 font-semibold text-foreground">{title}</h2>
      {right ? <span className="ml-auto text-xs leading-4 text-muted-foreground">{right}</span> : null}
    </div>
  );
}

/** The way from a summary to its own page, for SectionHeader's right edge. */
export function SectionLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      className="ub-ring group/link inline-flex items-center gap-1 rounded-sm text-xs leading-4 font-medium text-foreground-3 transition-colors duration-(--app-dur-tone) hover:text-foreground"
      href={href}
    >
      {children}
      <ArrowRightIcon className="size-3.5 transition-transform duration-(--app-dur-tone) motion-safe:group-hover/link:translate-x-0.5 motion-safe:group-active/link:translate-x-1" />
    </Link>
  );
}
