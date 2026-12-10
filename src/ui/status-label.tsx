import type { ReactNode } from "react";

export type StatusTone = "neutral" | "success" | "warning" | "danger";

export function StatusLabel({
  children,
  tone,
}: {
  children: ReactNode;
  tone: StatusTone;
}) {
  const toneClass =
    tone === "success"
      ? "border-success/25 bg-success-tint text-success"
      : tone === "warning"
        ? "border-warning-text/25 bg-warning-tint text-warning-text"
        : tone === "danger"
          ? "border-destructive/25 bg-destructive-tint text-destructive"
          : "border-border bg-background text-foreground-3";

  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-xs leading-4 font-medium ${toneClass}`}
    >
      {children}
    </span>
  );
}
