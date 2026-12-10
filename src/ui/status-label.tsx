import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";

export type StatusTone = "neutral" | "success" | "warning" | "danger";

const TONE = {
  success: { variant: "status", className: "border-success/25 bg-success-tint text-success" },
  warning: { variant: "warning", className: "border-warning-text/25 bg-warning-tint text-warning-text" },
  danger: { variant: "destructive", className: "border-destructive/25 bg-destructive-tint text-destructive" },
  neutral: { variant: "status", className: "border-border bg-background text-foreground-3" },
} as const;

/** A rounded status tag with a tinted edge, on the base Badge. */
export function StatusLabel({ children, tone }: { children: ReactNode; tone: StatusTone }) {
  return (
    <Badge
      className={`h-auto w-auto justify-start gap-0 overflow-visible px-2.5 py-0.5 text-xs leading-4 font-medium ${TONE[tone].className}`}
      variant={TONE[tone].variant}
    >
      {children}
    </Badge>
  );
}
