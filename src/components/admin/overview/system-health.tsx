import type { SystemRowView } from "@/lib/contracts/admin-insights-view";
import { StatusDot } from "@/ui/status";
import { Tip } from "@/ui/tip";

const DOT = { ok: "success", warning: "warning", error: "danger" } as const;
const TEXT = { ok: "text-foreground-3", warning: "text-warning-text", error: "text-destructive" } as const;

/** What Brain checks, side by side: each service with its state and what the state rests on. */
export function SystemHealth({ rows }: { rows: SystemRowView[] }) {
  return (
    <ul
      aria-label="System"
      className="m-0 grid list-none gap-x-6 gap-y-4 p-0 [grid-template-columns:repeat(auto-fit,minmax(--spacing(44),1fr))]"
    >
      {rows.map((row) => (
        <li className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] content-start items-center gap-x-2 gap-y-0.5" key={row.id}>
          <StatusDot tone={DOT[row.status]} />
          <span className="text-sm leading-5 text-foreground">{row.name}</span>
          <span className={`col-start-2 text-xs leading-4 ${TEXT[row.status]}`}>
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
