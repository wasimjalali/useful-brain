import { CircleCheckIcon, CircleXIcon, LockIcon, TicketIcon } from "@/components/icons";
import { Button } from "@/ui/button";
import { StatusPill } from "@/ui/status";
import type { ApprovalView } from "@/lib/contracts/chat-view";

export function ApprovalCard({
  approval,
  busy = false,
  onApprove,
  onDeny,
  onOpenTicket,
}: {
  approval: ApprovalView;
  busy?: boolean;
  onApprove?: () => void;
  onDeny?: () => void;
  onOpenTicket?: () => void;
}) {
  if (approval.status === "pending") {
    return (
      <section
        aria-label="Approval needed"
        className="max-w-[640px] rounded-2xl bg-fill-picked shadow-[0_0_0_1px_var(--app-edge),var(--elevation-float)]"
      >
        <header className="flex items-center gap-2 px-4 pt-3.5">
          <TicketIcon className="size-4 text-foreground-3" />
          <h3 className="m-0 flex-1 text-base leading-5 font-semibold text-foreground">Needs your approval</h3>
          <span className="text-xs leading-4 text-foreground-3">Create ticket</span>
        </header>
        <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 px-4 py-3 font-mono text-[13px] leading-5">
          {approval.args.map(([key, value]) => (
            <div className="contents" key={key}>
              <dt className="text-muted-foreground">{key}</dt>
              <dd className="m-0 break-words text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
        <footer className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3">
          <span className="flex flex-1 items-center gap-1.5 text-xs leading-4 text-muted-foreground">
            <LockIcon className="size-3.5" />
            Approves these exact arguments only
          </span>
          <Button disabled={busy} onClick={onDeny} size={32} variant="secondary">
            Deny
          </Button>
          <Button disabled={busy} onClick={onApprove} size={32} variant="primary">
            Approve and run
          </Button>
        </footer>
      </section>
    );
  }

  if (approval.status === "done") {
    const created = new Date(approval.createdAt);
    const time = `${String(created.getHours()).padStart(2, "0")}:${String(created.getMinutes()).padStart(2, "0")}`;
    return (
      <section
        aria-label="Ticket created"
        className="flex max-w-[640px] flex-col gap-2.5 rounded-xl bg-fill-picked px-3.5 py-3 shadow-[0_0_0_1px_var(--app-edge),var(--elevation-float)]"
      >
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill tone="active">
            <CircleCheckIcon className="size-3.5" />
            Created
          </StatusPill>
          <b className="font-mono text-[13.5px] font-semibold text-foreground">{approval.ticketId}</b>
          <span className="rounded-sm bg-fill px-1.5 py-0.5 text-xs leading-4 font-medium text-foreground-3">
            {approval.priority}
          </span>
          <span className="flex-1" />
          {onOpenTicket ? (
            <Button onClick={onOpenTicket} size={32} variant="ghost">
              Open ticket ↗
            </Button>
          ) : null}
        </div>
        <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3.5 gap-y-1 text-[13px]">
          <dt className="text-muted-foreground">Customer</dt>
          <dd className="m-0 break-words text-foreground">{approval.customer}</dd>
          <dt className="text-muted-foreground">Subject</dt>
          <dd className="m-0 break-words text-foreground">{approval.subject}</dd>
          <dt className="text-muted-foreground">Time</dt>
          <dd className="m-0 text-foreground">{time}</dd>
        </dl>
      </section>
    );
  }

  return (
    <div className="flex max-w-[640px] items-center gap-3 rounded-card bg-fill px-4 py-3 text-base leading-5 text-foreground-3">
      <CircleXIcon className="size-4 shrink-0" />
      {approval.status === "denied"
        ? "Denied. Nothing was run."
        : "This approval expired. Ask again to get a fresh one."}
    </div>
  );
}
