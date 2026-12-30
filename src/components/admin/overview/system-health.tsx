import type { SystemRowView } from "@/lib/contracts/admin-insights-view";
import { StatusDot } from "@/ui/status";
import { Tip } from "@/ui/tip";

const DOT = { ok: "success", warning: "warning", error: "danger" } as const;
const TEXT = { ok: "text-foreground-3", warning: "text-warning-text", error: "text-destructive" } as const;

/** What Brain checks, on one quiet line: each service with its state and what the state rests on. */
export function SystemHealth({ rows }: { rows: SystemRowView[] }) {
  return (
    <ul aria-label="System" className="m-0 flex list-none flex-wrap gap-x-5 gap-y-1.5 p-0 text-xs leading-4">
      {rows.map((row) => (
        <li className="flex min-w-0 items-center gap-1.5" key={row.id}>
          <StatusDot tone={DOT[row.status]} />
          <span className="text-foreground">{row.name}</span>
          <span className={TEXT[row.status]}>
            <Detail row={row} />
          </span>
        </li>
      ))}
    </ul>
  );
}

function Detail({ row }: { row: SystemRowView }) {
  const synced = row.mono ? /^Synced to (.+)$/.exec(row.detail ?? "") : null;
  if (synced) {
    return (
      <>
        Synced to{" "}
        <Tip text={row.title}>
          <span className="font-mono">{synced[1]}</span>
        </Tip>
      </>
    );
  }
  const text = row.detail ?? (row.status === "ok" ? "Healthy" : "");
  return row.mono || row.title ? (
    <Tip text={row.title}>
      <span className={row.mono ? "font-mono" : ""}>{text}</span>
    </Tip>
  ) : (
    text
  );
}
