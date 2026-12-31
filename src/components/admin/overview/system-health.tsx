import type { SystemRowView } from "@/lib/contracts/admin-insights-view";
import { StatusDot } from "@/ui/status";

const DOT = { ok: "success", idle: "faint", warning: "warning", error: "danger" } as const;
const TEXT = { ok: "text-foreground-3", idle: "text-foreground-3", warning: "text-warning-text", error: "text-destructive" } as const;

/** What Brain checks, on one quiet line: each service and connector with its state and what the state rests on. */
export function SystemHealth({ rows }: { rows: SystemRowView[] }) {
  return (
    <ul aria-label="System" className="m-0 flex list-none flex-wrap gap-x-5 gap-y-1.5 p-0 text-xs leading-4">
      {rows.map((row) => (
        <li className="flex min-w-0 items-center gap-1.5" key={row.id}>
          <StatusDot tone={DOT[row.status]} />
          <span className="text-foreground">{row.name}</span>
          <span className={TEXT[row.status]}>
            {row.detail ?? (row.status === "ok" ? "Healthy" : "")}
          </span>
        </li>
      ))}
    </ul>
  );
}
