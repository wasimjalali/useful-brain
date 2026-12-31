"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";

import { ProblemAlert } from "@/components/auth/problem-alert";
import { ConnectorLogo, type ConnectorId } from "@/components/connector-logo";
import { ArrowLeftIcon, ExternalLinkIcon } from "@/components/icons";
import { statusLine, type ConnectorSummary, type NextStep } from "@/components/settings/connector-summary";
import { CHANGE_LABEL, changeCounts } from "@/components/settings/drive-status";
import { SettingsRow, SettingsRowsSkeleton } from "@/components/settings/settings-rows";
import { markPagesChanged } from "@/components/shell/page-freshness";
import type { DriveChange, DriveDraftOutcome } from "@/lib/contracts/drive-connector";
import { CONNECTOR_SETUP_HREF } from "@/lib/open-site";
import { Button, ButtonLink, IconButton } from "@/ui/button";
import { StatusDot, type StatusTone } from "@/ui/status";

const SOURCES = "/admin/sources";
/** A longer list of files folds to this many. */
const FOLD = 5;

/** A connector's state as a small pill, beside its button. */
export function StateTag({ tone, children }: { tone: StatusTone; children: ReactNode }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-fill py-0.5 pl-2 pr-2.5 text-[11px] text-foreground-3">
      <StatusDot tone={tone} />
      {children}
    </span>
  );
}

/** Where a connection stands, in one line. The dot breathes while it changes by itself. */
export function StatusLine({ tone, moving = false, children }: { tone: StatusTone; moving?: boolean; children: ReactNode }) {
  return (
    <span className="flex items-baseline gap-1.75 text-xs leading-4 text-foreground-3" role="status">
      <span aria-hidden="true" className={moving ? "pulse-dot inline-flex" : "inline-flex"}>
        <StatusDot tone={tone} />
      </span>
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </span>
  );
}

export function SummaryLine({ summary, now, extra }: { summary: ConnectorSummary; now: number; extra?: string | null }) {
  return (
    <StatusLine moving={summary.moving} tone={summary.tone}>
      {statusLine(summary, now)}
      {extra ? ` · ${extra}` : null}
    </StatusLine>
  );
}

/** Goes to Sources with what's there now: a page already on screen behind Settings is read again too. */
export function SourcesLink({ variant, subject }: { variant?: "primary" | "secondary"; subject?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  return (
    <ButtonLink
      aria-label={subject ? `Open Sources, ${subject}` : undefined}
      href={SOURCES}
      onClick={() => {
        markPagesChanged();
        if (pathname === SOURCES) router.refresh();
      }}
      size={32}
      variant={variant}
    >
      Open Sources
    </ButtonLink>
  );
}

const NEXT_LABEL: Record<Exclude<NextStep, "sources" | null>, string> = {
  sync: "Sync now",
  syncing: "Syncing",
  token: "Replace token",
  resume: "Resume",
  reconnect: "Connect again",
};

/** The one next step. It stays the same button while its label changes, so focus can stay on it. */
export function NextButton({
  next,
  subject,
  busy,
  variant,
  focusKey,
  onNext,
}: {
  next: NextStep;
  /** Names the connection where several rows have the same button. */
  subject?: string;
  busy: boolean;
  variant?: "primary" | "secondary";
  focusKey?: string;
  onNext: (next: Exclude<NextStep, "sources" | "syncing" | null>) => void;
}) {
  if (next === null) return null;
  if (next === "sources") return <SourcesLink subject={subject} variant={variant} />;
  const label = NEXT_LABEL[next];
  return (
    <Button
      aria-label={subject ? `${label}, ${subject}` : undefined}
      data-focus-key={focusKey}
      disabled={busy || next === "syncing"}
      onClick={() => {
        if (next !== "syncing") onNext(next);
      }}
      size={32}
      variant={variant}
    >
      {label}
    </Button>
  );
}

/** The top of every connector view: the way back, the logo, what it's about and where it stands, then its next step. */
export function ConnectorHeader({
  id,
  title,
  aside,
  line,
  detail,
  action,
  backLabel,
  onBack,
  headingRef,
}: {
  id: ConnectorId;
  title: ReactNode;
  /** Beside the title, such as a link to the original. */
  aside?: ReactNode;
  line?: ReactNode;
  /** Why, or what happens next, under the header. */
  detail?: ReactNode;
  action?: ReactNode;
  backLabel: string;
  onBack: () => void;
  /** Takes focus when a view opens (usePanelFocus). */
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  return (
    <div className="flex flex-col gap-2.5">
      <div className="-ml-2 flex items-center gap-2">
        <IconButton aria-label={`Back to ${backLabel}`} onClick={onBack}>
          <ArrowLeftIcon className="size-4" />
        </IconButton>
        <ConnectorLogo id={id} />
        <div className="ml-1 flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex min-w-0 items-center">
            <h3 className="min-w-0 text-base leading-5 font-semibold wrap-anywhere outline-none" ref={headingRef} tabIndex={-1}>
              {title}
            </h3>
            {aside}
          </div>
          {line}
        </div>
        {action}
      </div>
      {detail ? <p className="text-[13px] leading-5 wrap-anywhere text-foreground-3">{detail}</p> : null}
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

/**
 * Focus for a panel whose views and buttons come and go: set `next` to a `data-focus-key`, an element or "heading", and
 * it takes focus once nothing is on its way. One that's gone or disabled by then gives it to the view's heading.
 * `first` is where focus goes when the panel opens.
 */
export function usePanelFocus(busy: boolean, first: string | null = "heading") {
  const root = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const next = useRef<string | HTMLElement | null>(first);
  useEffect(() => {
    const wanted = next.current;
    if (busy || wanted === null) return;
    next.current = null;
    const target =
      typeof wanted === "string"
        ? [...(root.current?.querySelectorAll<HTMLElement>("[data-focus-key]") ?? [])].find((el) => el.dataset.focusKey === wanted)
        : wanted;
    (target?.isConnected && !target.matches(":disabled") ? target : heading.current)?.focus();
  });
  return {
    root,
    heading,
    focusNext: (target: string | HTMLElement) => {
      next.current = target;
    },
    /** Keeps focus on what has it through a change that disables it meanwhile. */
    keepFocus: () => {
      const active = document.activeElement;
      next.current = active instanceof HTMLElement && root.current?.contains(active) ? active : null;
    },
  };
}

/** The steps of connecting something, in order. The role is there for Safari, which drops an unstyled list's semantics. */
export function Steps({ children }: { children: ReactNode }) {
  return (
    <ol className="flex flex-col gap-5" role="list">
      {children}
    </ol>
  );
}

export function Step({ n, title, aside, children }: { n: number; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <li className="group/step flex gap-3">
      <div aria-hidden="true" className="flex flex-col items-center gap-2">
        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-fill text-xs font-medium tabular-nums">{n}</span>
        <span className="-mb-3 w-px flex-1 bg-border group-last/step:hidden" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2.5 pt-0.5">
        <div className="flex items-center justify-between gap-3">
          <h4 className="text-[13px] leading-5 font-medium">{title}</h4>
          {aside}
        </div>
        {children}
      </div>
    </li>
  );
}

/** A link to the maker's own site, where a step continues in a new tab. */
export function StepLink({ href, label, ref, children }: { href: string; label?: string; ref?: Ref<HTMLAnchorElement>; children: ReactNode }) {
  return (
    <a
      aria-label={label}
      className="ub-ring inline-flex shrink-0 items-center gap-1.5 rounded-sm text-[13px] leading-5 font-medium underline decoration-border underline-offset-4 hover:decoration-foreground"
      href={href}
      ref={ref}
      rel="noopener noreferrer"
      target="_blank"
    >
      {children}
      <ExternalLinkIcon className="size-3.5" />
    </a>
  );
}

/** A connector that has no key on this install: what that means, and the operator's steps to add it. */
export function NotSetUp({ id, children }: { id: keyof typeof CONNECTOR_SETUP_HREF; children: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-[13px] leading-5 text-foreground-3">{children}</p>
      <StepLink href={CONNECTOR_SETUP_HREF[id]}>Open the setup steps</StepLink>
    </div>
  );
}

/** The end of a form: what went wrong last, right where the button is, then the buttons. */
export function FormEnd({
  problem,
  submitLabel,
  disabled,
  onCancel,
}: {
  problem?: string | null;
  submitLabel: string;
  disabled: boolean;
  onCancel?: () => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      {problem ? <ProblemAlert>{problem}</ProblemAlert> : null}
      <div className="flex justify-end gap-2">
        {onCancel ? (
          <Button onClick={onCancel} size={32} touch>
            Cancel
          </Button>
        ) : null}
        <Button disabled={disabled} size={onCancel ? 32 : undefined} touch type="submit" variant="primary">
          {submitLabel}
        </Button>
      </div>
    </div>
  );
}

/** One setting with its value under its title. Its button turns the row into the form, in the same place. */
export function EditableRow({
  title,
  value,
  editLabel,
  buttonLabel = "Edit",
  editing,
  disabled = false,
  onEdit,
  children,
}: {
  title: string;
  value: ReactNode;
  /** The button's full name, and its focus key. */
  editLabel: string;
  buttonLabel?: string;
  editing: boolean;
  disabled?: boolean;
  onEdit?: () => void;
  /** The form. */
  children: ReactNode;
}) {
  const form = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!editing) return;
    // The picked option first: a radio picks itself when it takes focus, so another one would change the choice.
    const first = ['[role="radio"][aria-checked="true"]', "input"].map((what) => form.current?.querySelector<HTMLElement>(what)).find(Boolean);
    first?.focus();
  }, [editing]);
  if (!editing) {
    return (
      <SettingsRow description={value} title={title} wrap>
        {onEdit ? (
          <Button aria-label={editLabel} data-focus-key={editLabel} disabled={disabled} onClick={onEdit} size={32} touch>
            {buttonLabel}
          </Button>
        ) : undefined}
      </SettingsRow>
    );
  }
  return (
    // The rows' own divider class: it draws a line only between two that both carry it, so the row after needs it here.
    <div
      className="status-rise flex flex-col gap-3 px-4 py-3 [&+&]:border-t [&+&]:border-border"
      ref={form}
      role="listitem"
    >
      <span className="text-[13px] leading-5 font-medium">{title}</span>
      {children}
    </div>
  );
}

export function When({ at }: { at: number }) {
  return (
    <time dateTime={new Date(at).toISOString()} suppressHydrationWarning>
      {new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
    </time>
  );
}

/** A list of files, the first few until it's opened. */
export function Folded<T>({ items, children }: { items: T[]; children: (shown: T[]) => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {children(open ? items : items.slice(0, FOLD))}
      {items.length > FOLD ? (
        <div className="-ml-3">
          <Button aria-expanded={open} onClick={() => setOpen(!open)} size={32} variant="ghost">
            {open ? "Show fewer" : `Show all ${items.length} files`}
          </Button>
        </div>
      ) : null}
    </>
  );
}

/** What the newest sync that found something put into its draft, and what became of it. */
export function WhatChanged({
  at,
  changes,
  outcome,
  autoPublished = false,
}: {
  at: number;
  changes: DriveChange[];
  outcome: DriveDraftOutcome;
  autoPublished?: boolean;
}) {
  const ending =
    outcome === "published"
      ? autoPublished
        ? "Published by itself"
        : "Published by an admin"
      : outcome === "discarded"
        ? "Discarded"
        : outcome === "failed"
          ? "Didn't go live"
          : null;
  return (
    <section aria-label="What changed" className="flex flex-col gap-2">
      <h4 className="text-xs leading-4 font-medium text-muted-foreground">What changed</h4>
      <p className="text-[13px] leading-5">
        {changeCounts(changes)}
        <span className="text-muted-foreground">
          {" · "}
          <When at={at} />
          {ending ? ` · ${ending}` : null}
        </span>
      </p>
      <Folded items={changes}>
        {(shown) => (
          <ul className="flex flex-col gap-1">
            {shown.map((file, index) => (
              <li className="flex gap-3 text-[13px] leading-5" key={index}>
                <span className="w-16 shrink-0 text-muted-foreground">{CHANGE_LABEL[file.kind]}</span>
                <span className="min-w-0 wrap-anywhere">{file.name}</span>
              </li>
            ))}
          </ul>
        )}
      </Folded>
    </section>
  );
}
