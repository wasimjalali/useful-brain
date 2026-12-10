import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";

const DOT_COLOR = {
  success: "var(--app-success)",
  warning: "var(--warning-text)",
  danger: "var(--destructive)",
  ink: "var(--foreground)",
  muted: "var(--foreground-3)",
  faint: "var(--faint)",
} as const;

export type StatusTone = keyof typeof DOT_COLOR;

export function StatusDot({ tone, label }: { tone: StatusTone; label?: string }) {
  return (
    <span
      aria-hidden={label ? undefined : true}
      aria-label={label}
      className="inline-block shrink-0 rounded-full"
      role={label ? "img" : undefined}
      style={{ width: 7, height: 7, background: DOT_COLOR[tone] }}
    />
  );
}

const PILL_TONE = {
  active: { variant: "secondary", className: "bg-success-tint text-success" },
  draft: { variant: "secondary", className: "bg-fill text-foreground-3" },
  failed: { variant: "destructive", className: "bg-destructive-tint text-destructive" },
} as const;

/** A generation's state on the base Badge: a small square-cornered tag in its tone's tint. */
export function StatusPill({
  tone,
  children,
}: {
  tone: keyof typeof PILL_TONE;
  children: ReactNode;
}) {
  return (
    <Badge
      className={`h-5.5 w-auto justify-start gap-0 overflow-visible rounded-sm border-0 px-2 text-xs font-medium ${PILL_TONE[tone].className}`}
      data-tone={tone}
      variant={PILL_TONE[tone].variant}
    >
      {children}
    </Badge>
  );
}
