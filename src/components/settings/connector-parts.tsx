import type { ReactNode, Ref } from "react";

import { ConnectorLogo, type ConnectorId } from "@/components/connector-logo";
import { ArrowLeftIcon } from "@/components/icons";
import { SettingsRowsSkeleton } from "@/components/settings/settings-rows";
import { Button } from "@/ui/button";
import { StatusDot, type StatusTone } from "@/ui/status";

/** A connector's state as a small pill, beside its button. */
export function StateTag({ tone, children }: { tone: StatusTone; children: ReactNode }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-fill py-0.5 pl-2 pr-2.5 text-[11px] text-foreground-3">
      <StatusDot tone={tone} />
      {children}
    </span>
  );
}

/** The top of a connector's panel: the way back, then its logo beside what this view is about. */
export function ConnectorHeader({
  id,
  title,
  backLabel,
  onBack,
  headingRef,
  children,
}: {
  id: ConnectorId;
  title: ReactNode;
  backLabel: string;
  onBack: () => void;
  /** Takes focus when a view opens (DriveConnector). */
  headingRef?: Ref<HTMLHeadingElement>;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="-ml-3">
        <Button icon={<ArrowLeftIcon className="size-4" />} onClick={onBack} size={32} variant="ghost">
          {backLabel}
        </Button>
      </div>
      <div className="flex items-center gap-3">
        <ConnectorLogo id={id} />
        <h3 className="min-w-0 text-base leading-5 font-semibold wrap-anywhere outline-none" ref={headingRef} tabIndex={-1}>
          {title}
        </h3>
        {children}
      </div>
    </div>
  );
}

export function ConnectorLoading() {
  return (
    <>
      <span className="sr-only" role="status">
        Loading
      </span>
      <SettingsRowsSkeleton rows={3} />
    </>
  );
}

/** Where a connection stands, with what to do about it under a hairline. */
export function StatusCard({
  tone,
  label,
  detail,
  aside,
  actions,
}: {
  tone: StatusTone;
  label: string;
  detail?: ReactNode;
  /** Where to go next, beside the status. */
  aside?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="rounded-lg shadow-edge">
      <div className="flex items-center gap-3 px-4 py-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5" role="status">
          <span className="flex items-center gap-2 text-[13px] leading-5 font-medium">
            <StatusDot tone={tone} />
            {label}
          </span>
          {detail ? <span className="text-xs leading-4 wrap-anywhere text-muted-foreground">{detail}</span> : null}
        </div>
        {aside}
      </div>
      {actions ? <div className="flex flex-wrap gap-2 border-t border-border px-4 py-3">{actions}</div> : null}
    </div>
  );
}

/** The steps of connecting something, in order. The role is there for Safari, which drops an unstyled list's semantics. */
export function Steps({ children }: { children: ReactNode }) {
  return (
    <ol className="flex flex-col gap-5" role="list">
      {children}
    </ol>
  );
}

export function Step({ n, title, note, children }: { n: number; title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <li className="group/step flex gap-3">
      <div aria-hidden="true" className="flex flex-col items-center gap-2">
        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-fill text-xs font-medium tabular-nums">{n}</span>
        <span className="-mb-3 w-px flex-1 bg-border group-last/step:hidden" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2.5 pt-0.5">
        <div className="flex flex-col gap-0.5">
          <h4 className="text-[13px] leading-5 font-medium">{title}</h4>
          {note ? <p className="text-xs leading-4 text-muted-foreground">{note}</p> : null}
        </div>
        {children}
      </div>
    </li>
  );
}
