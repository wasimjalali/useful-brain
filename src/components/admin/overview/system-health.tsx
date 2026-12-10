import { Item, ItemGroup } from "@/components/ui/item";
import { StatusDot } from "@/ui/status";
import type { SystemRowView } from "@/lib/contracts/admin-insights-view";

import { SectionHeader } from "./section-header";
import { Tip } from "@/ui/tip";

const DOT = { ok: "success", warning: "warning", error: "danger" } as const;
const ROW = "h-10 flex-nowrap gap-2.5 rounded-none border-0 border-b border-border p-0 text-[length:inherit]";
const TEXT = { ok: "text-foreground-3", warning: "text-warning-text", error: "text-destructive" } as const;

export function SystemHealth({ rows }: { rows: SystemRowView[] }) {
  const warnings = rows.filter((r) => r.status !== "ok").length;
  return (
    <section className="flex flex-col">
      <SectionHeader
        right={warnings ? <span className="text-warning-text">{`${warnings} ${warnings === 1 ? "warning" : "warnings"}`}</span> : null}
        title="System"
      />
      <ItemGroup className="gap-0">
        {rows.map((r) => (
          <Item className={ROW} key={r.id} role="listitem">
            <StatusDot tone={DOT[r.status]} />
            <span className="flex-1 text-[13px] text-foreground">{r.name}</span>
            <span className={`text-xs leading-4 ${TEXT[r.status]}`}>
              <Detail row={r} />
            </span>
          </Item>
        ))}
      </ItemGroup>
    </section>
  );
}

function Detail({ row }: { row: SystemRowView }) {
  const synced = row.mono ? /^Synced to (.+)$/.exec(row.detail ?? "") : null;
  if (synced) {
    return (
      <>
        Synced ·{" "}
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
