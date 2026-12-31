import type { ReactNode } from "react";

import { ChevronRightIcon, CircleCheckIcon, CircleXIcon, ClockIcon } from "@/components/icons";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Spinner } from "@/components/ui/spinner";
import type { ActiveGenerationView, DraftGenerationView, PastGenerationView } from "@/lib/contracts/admin-manage-view";
import { NOTHING_LIVE } from "@/lib/empty-library";
import { shortGenerationId } from "@/lib/labels";
import { Button } from "@/ui/button";
import { Meter } from "@/ui/meter";
import { HEADLINE, Panel } from "@/ui/panel";
import { Stat, StatList } from "@/ui/stat";
import { Tip } from "@/ui/tip";

import { PastGenerations } from "./past-generations";

type Lead = {
  headline: string;
  icon?: ReactNode;
  /** The state in full: how far it is, what the checks found or why they failed. */
  detail?: string;
  /** What the checks noticed that doesn't stop the draft. */
  warning?: string;
  /** What it means for readers, and what to do about it. */
  next?: string;
};

function progressOf(draft: Extract<DraftGenerationView, { state: "building" }>): number {
  return draft.totalChunks > 0 ? Math.min(100, Math.round((draft.embeddedChunks / draft.totalChunks) * 100)) : 0;
}

/** "91 documents live, updated 29 Dec 2026". */
function liveLine({ documents, promotedLabel }: ActiveGenerationView): string {
  return `${documents} ${documents === 1 ? "document" : "documents"} live, updated ${promotedLabel}`;
}

function leadFor(active: ActiveGenerationView, draft: DraftGenerationView | null): Lead {
  if (!draft) {
    return active.documents === 0
      ? { headline: NOTHING_LIVE, next: "Upload documents, then promote the draft they build." }
      : { headline: liveLine(active) };
  }
  switch (draft.state) {
    case "building":
      return {
        headline: draft.label === "Re-index draft" ? "Building a re-index draft" : "Building a draft",
        icon: <Spinner className="text-foreground-3" label="Building draft" />,
        detail: draft.summary,
        next: "Readers keep the live documents until you promote the draft.",
      };
    case "checking":
      return {
        headline: "Checking the draft",
        icon: <Spinner className="text-foreground-3" label="Running checks" />,
        detail: draft.summary,
        next: draft.slow
          ? "This is taking longer than usual. The checks try again by themselves for up to about 2 hours, and you can promote the draft once they pass."
          : "You can promote it once the checks pass, usually within 5 minutes.",
      };
    case "checks_passed":
      return {
        headline: "A draft is ready to promote",
        icon: <CircleCheckIcon className="size-4 text-success" />,
        detail: draft.summary,
        warning: draft.warning,
        next: "Readers switch to it as soon as you promote it.",
      };
    case "checks_failed":
      return {
        headline: "The draft can't go live",
        icon: <CircleXIcon className="size-4 text-destructive" />,
        detail: draft.summary,
        next: draft.canRerun
          ? "Readers still see the live documents."
          : "Readers still see the live documents. Discard the draft, or change it and the checks run again.",
      };
    case "paused":
      return {
        headline: "The draft's checks are paused",
        icon: <ClockIcon className="size-4 text-warning-text" />,
        detail: draft.summary,
        next: "Readers still see the live documents.",
      };
  }
}

function Fold({ label, count, children }: { label: string; count?: number; children: ReactNode }) {
  return (
    <Collapsible className="-mb-1 border-t border-border pt-3">
      <CollapsibleTrigger className="ub-ring group/fold -ml-1 inline-flex items-center gap-1.5 rounded-sm px-1 py-1 text-sm leading-5 text-foreground-3 hover:text-foreground">
        <ChevronRightIcon
          aria-hidden="true"
          className="size-4 transition-transform duration-(--app-dur-color) group-data-[state=open]/fold:rotate-90"
        />
        {label}
        {count === undefined ? null : <span className="text-muted-foreground">{count}</span>}
      </CollapsibleTrigger>
      <CollapsibleContent>{children}</CollapsibleContent>
    </Collapsible>
  );
}

/**
 * What readers see now, and the one draft that would change it. A draft leads, with its state in full and its
 * actions; the active generation's technical facts are folded under it, then the way back to an earlier one.
 */
export function GenerationCard({
  active,
  draft,
  draftCheck,
  pastGenerations = [],
  busy = false,
  onPromote,
  onDiscard,
  onRerunChecks,
  onRollback,
}: {
  active: ActiveGenerationView;
  draft: DraftGenerationView | null;
  /** What comparing a ready draft's new documents with the rest found. */
  draftCheck?: ReactNode;
  pastGenerations?: PastGenerationView[];
  /** True while a request on Sources is in flight. */
  busy?: boolean;
  onPromote: () => void;
  onDiscard: () => void;
  onRerunChecks: () => void;
  onRollback: (generation: PastGenerationView) => void;
}) {
  const lead = leadFor(active, draft);
  const ready = draft?.state === "checks_passed";
  return (
    <Panel className="gap-5 py-5" label="Generations">
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
        <div className="flex min-w-0 flex-1 basis-80 flex-col gap-1">
          <h2 className={HEADLINE}>{lead.headline}</h2>
          {lead.detail ? (
            <div className="flex items-start gap-2 text-sm leading-5 text-foreground">
              <span className="flex h-5 shrink-0 items-center">{lead.icon}</span>
              <span className="min-w-0 wrap-anywhere">{lead.detail}</span>
            </div>
          ) : null}
          {lead.warning ? <p className="m-0 text-sm leading-5 text-warning-text">{lead.warning}</p> : null}
          {lead.next ? <p className="m-0 text-sm leading-5 text-foreground-3">{lead.next}</p> : null}
          {draft && active.documents > 0 ? <p className="m-0 text-sm leading-5 text-foreground-3">{liveLine(active)}</p> : null}
        </div>
        {draft ? (
          <div className="flex flex-wrap gap-2 pt-1">
            {draft.state === "checks_failed" && draft.canRerun ? (
              <Button disabled={busy} onClick={onRerunChecks} variant="secondary">
                Re-run checks
              </Button>
            ) : null}
            <Button disabled={busy} onClick={onDiscard} variant="secondary">
              Discard
            </Button>
            <Button disabled={!ready || busy} onClick={onPromote} variant={ready ? "primary" : "secondary"}>
              Promote draft
            </Button>
          </div>
        ) : null}
      </div>
      {draft?.state === "building" && draft.totalChunks > 0 ? (
        <div className="flex items-center gap-3">
          <Meter className="min-w-0 flex-1" label="Embedding progress" percent={progressOf(draft)} />
          <span className="text-xs leading-4 text-foreground-3">{progressOf(draft)}%</span>
        </div>
      ) : null}
      {draftCheck}
      <Fold label="Details">
        <div className="flex flex-col gap-3 pt-3">
          <StatList className="[grid-template-columns:repeat(auto-fit,minmax(--spacing(25),1fr))]">
            <Stat hint={active.id} label="Active generation" mono value={shortGenerationId(active.id)} />
            <Stat label="Chunks" value={String(active.chunks)} />
            <Stat label="Retrieval" value={active.retrieval} />
          </StatList>
          {draft ? (
            <p className="m-0 text-xs leading-4 text-muted-foreground">
              {"Draft "}
              <Tip text={draft.id}>
                <span className="font-mono">{shortGenerationId(draft.id)}</span>
              </Tip>
            </p>
          ) : null}
        </div>
      </Fold>
      {pastGenerations.length > 0 ? (
        <Fold count={pastGenerations.length} label="Past generations">
          <PastGenerations busy={busy} generations={pastGenerations} onRollback={onRollback} />
        </Fold>
      ) : null}
    </Panel>
  );
}
