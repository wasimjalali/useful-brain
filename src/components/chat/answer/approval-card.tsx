import { useSyncExternalStore } from "react";

import { CircleCheckIcon, CircleXIcon, LockIcon, TicketIcon } from "@/components/icons";
import {
  Confirmation,
  ConfirmationAccepted,
  ConfirmationAction,
  ConfirmationActions,
  ConfirmationRejected,
  ConfirmationRequest,
  type ConfirmationState,
} from "@/components/ai-elements/confirmation";
import { cn } from "@/lib/utils";
import { appButton, Button } from "@/ui/button";
import { StatusPill } from "@/ui/status";
import type { ApprovalCardView } from "@/lib/contracts/chat-view";

const subscribe = () => () => {};

/** How the card's states map onto the tool approval states AI Elements' Confirmation knows. */
function confirmationOf(approval: ApprovalCardView): { state: ConfirmationState; approved?: boolean } {
  switch (approval.status) {
    case "pending":
      return { state: "approval-requested" };
    case "done":
      return { state: "output-available", approved: true };
    case "denied":
    case "expired":
      // Turned down, by the person or by the clock: nothing ran.
      return { state: "output-denied", approved: false };
  }
}

// Confirmation is an Alert; the card keeps its own look and isn't announced as an alert.
const CARD = "max-w-[640px] gap-0 border-0 p-0 text-left shadow-[0_0_0_1px_var(--app-edge),var(--elevation-float)]";

export function ApprovalCard({
  approval,
  busy = false,
  onApprove,
  onDeny,
  onOpenTicket,
}: {
  approval: ApprovalCardView;
  busy?: boolean;
  onApprove?: () => void;
  onDeny?: () => void;
  onOpenTicket?: () => void;
}) {
  const { state, approved } = confirmationOf(approval);
  const label = approval.status === "pending" ? "Approval needed" : approval.status === "done" ? "Ticket created" : undefined;
  return (
    <Confirmation
      approval={{ id: approval.status, approved }}
      aria-label={label}
      className={cn(
        CARD,
        approval.status === "pending" && "block rounded-2xl bg-fill-picked",
        approval.status === "done" && "gap-2.5 rounded-xl bg-fill-picked px-3.5 py-3",
        (approval.status === "denied" || approval.status === "expired") &&
          "flex-row items-center gap-3 rounded-card bg-fill px-4 py-3 text-base leading-5 text-foreground-3 shadow-none has-[>svg]:gap-x-3 *:[svg]:translate-y-0",
      )}
      role={label ? "region" : undefined}
      state={state}
    >
      <ConfirmationRequest>
        {approval.status === "pending" ? <Request approval={approval} /> : null}
      </ConfirmationRequest>
      <ConfirmationActions className="flex-wrap justify-start self-stretch border-t border-border px-4 py-3">
        <span className="flex flex-1 items-center gap-1.5 text-xs leading-4 text-muted-foreground">
          <LockIcon className="size-3.5" />
          Approves only this ticket. Any change asks again.
        </span>
        <ConfirmationAction className={appButton({ variant: "secondary", size: 32, icon: false })} disabled={busy} onClick={onDeny} variant="soft">
          Deny
        </ConfirmationAction>
        <ConfirmationAction className={appButton({ variant: "primary", size: 32, icon: false })} disabled={busy} onClick={onApprove} variant="default">
          Approve and run
        </ConfirmationAction>
      </ConfirmationActions>
      <ConfirmationAccepted>
        {approval.status === "done" ? <Created approval={approval} onOpenTicket={onOpenTicket} /> : null}
      </ConfirmationAccepted>
      <ConfirmationRejected>
        <CircleXIcon className="size-4 shrink-0" />
        {approval.status === "denied" ? "Denied. Nothing was run." : "This approval expired. Ask again to get a fresh one."}
      </ConfirmationRejected>
    </Confirmation>
  );
}

function Request({ approval }: { approval: Extract<ApprovalCardView, { status: "pending" }> }) {
  return (
    <>
      <header className="flex items-center gap-2 px-4 pt-3.5">
        <TicketIcon className="size-4 text-foreground-3" />
        <h3 className="m-0 flex-1 text-base leading-5 font-semibold text-foreground">Needs your approval</h3>
        <span className="text-xs leading-4 text-foreground-3">Create ticket</span>
      </header>
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 px-4 py-3 text-[13px] leading-5">
        {approval.args.map(([key, value]) => (
          <div className="contents" key={key}>
            <dt className="text-muted-foreground">{key}</dt>
            <dd className="m-0 break-words text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

function Created({
  approval,
  onOpenTicket,
}: {
  approval: Extract<ApprovalCardView, { status: "done" }>;
  onOpenTicket?: () => void;
}) {
  // The server doesn't know the viewer's time zone: it renders (and hydrates) UTC, then the browser shows local time.
  const local = useSyncExternalStore(subscribe, () => true, () => false);
  const time = `${new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: local ? undefined : "UTC" }).format(approval.createdAt)}${local ? "" : " UTC"}`;
  return (
    <>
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
            Open ticket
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
    </>
  );
}
