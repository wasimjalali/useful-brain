import type { ReactNode } from "react";

export function SettingsGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <p className="pl-0.5 text-[11.5px] text-muted-foreground">{label}</p>
      <div className="overflow-hidden rounded-lg shadow-[0_0_0_1px_var(--border)]">{children}</div>
    </div>
  );
}

export function SettingsRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-4 px-3 py-[9px] text-[13px] [&+&]:border-t [&+&]:border-border">
      <span className="shrink-0 text-foreground-3">{label}</span>
      <span className="flex min-w-0 flex-col items-end text-right">{children}</span>
    </div>
  );
}
