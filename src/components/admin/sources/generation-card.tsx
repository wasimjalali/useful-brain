import { CircleCheckIcon, CircleXIcon, ClockIcon } from "@/components/icons";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/ui/button";
import { shortGenerationId } from "@/lib/labels";
import { Meter } from "@/ui/meter";
import { StatusDot } from "@/ui/status";
import type { ActiveGenerationView, DraftGenerationView } from "@/lib/contracts/admin-manage-view";
import { Tip } from "@/ui/tip";

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs leading-4 font-medium text-muted-foreground">{label}</span>
      <span className="text-base leading-5 font-medium">{children}</span>
    </div>
  );
}

function Progress({ percent }: { percent: number }) {
  return (
    <>
      <Meter className="w-40 shrink-0" label="Embedding progress" percent={percent} />
      <span className="w-9 text-right text-xs leading-4 text-muted-foreground">{percent}%</span>
    </>
  );
}

function DraftRow({
  draft,
  busy,
  onPromote,
  onDiscard,
  onRerunChecks,
}: {
  draft: DraftGenerationView;
  busy: boolean;
  onPromote: () => void;
  onDiscard: () => void;
  onRerunChecks: () => void;
}) {
  const id = (
    <Tip text={draft.id}>
      <span className="font-mono text-xs leading-4 text-foreground-3">{shortGenerationId(draft.id)}</span>
    </Tip>
  );
  const canPromote = draft.state === "checks_passed" && !busy;
  const promote = (
    <Button
      disabled={!canPromote}
      onClick={onPromote}
      size={32}
      variant={draft.state === "checks_passed" ? "primary" : "secondary"}
    >
      Promote draft
    </Button>
  );
  const discard = (
    <Button disabled={busy} onClick={onDiscard} size={32} variant="ghost">
      Discard
    </Button>
  );

  let lead: React.ReactNode;
  let detail: string;
  let tail: React.ReactNode;

  if (draft.state === "building") {
    const percent =
      draft.totalChunks > 0
        ? Math.min(100, Math.round((draft.embeddedChunks / draft.totalChunks) * 100))
        : 0;
    lead = (
      <>
        <Spinner className="text-foreground-3" label="Building draft" />
        <span className="text-[13px] font-medium">{draft.label}</span>
      </>
    );
    detail = `Embedding ${draft.embeddedChunks} of ${draft.totalChunks} chunks · ${draft.documents} documents · ${draft.failed} failed`;
    tail = (
      <>
        <Progress percent={percent} />
        {discard}
        {promote}
      </>
    );
  } else {
    const [icon, title] =
      draft.state === "checking"
        ? [<Spinner className="text-foreground-3" key="i" label="Running checks" />, "Running checks"]
        : draft.state === "checks_passed"
        ? [<CircleCheckIcon className="size-4 text-success" key="i" />, "Checks passed"]
        : draft.state === "checks_failed"
          ? [<CircleXIcon className="size-4 text-destructive" key="i" />, "Checks failed"]
          : [<ClockIcon className="size-4 text-warning-text" key="i" />, "Checks paused"];
    lead = (
      <>
        {icon}
        <span className="text-[13px] font-medium">{title}</span>
      </>
    );
    detail = draft.summary;
    tail = (
      <>
        {draft.state === "checks_failed" && draft.canRerun ? (
          <Button disabled={busy} onClick={onRerunChecks} size={32} variant="secondary">
            Re-run checks
          </Button>
        ) : null}
        {discard}
        {promote}
      </>
    );
  }

  return (
    <div className="flex items-center gap-3 border-t border-border py-3 pr-4 pl-5">
      {lead}
      {id}
      <Tip text={detail}>
        <span className="min-w-0 truncate text-[13px] text-foreground-3">{detail}</span>
      </Tip>
      <span className="flex-1" />
      {tail}
    </div>
  );
}

export function GenerationCard({
  active,
  draft,
  busy = false,
  onPromote,
  onDiscard,
  onRerunChecks,
}: {
  active: ActiveGenerationView;
  draft: DraftGenerationView | null;
  /** True while a request on Sources is in flight. */
  busy?: boolean;
  onPromote: () => void;
  onDiscard: () => void;
  onRerunChecks: () => void;
}) {
  return (
    <section
      aria-label="Generations"
      className="rounded-2xl bg-fill-picked"
      style={{ boxShadow: "0 0 0 1px var(--app-edge), var(--elevation-float)" }}
    >
      <div className="grid grid-cols-[minmax(0,1.4fr)_repeat(4,minmax(0,1fr))] items-center px-5 py-4">
        <div className="flex flex-col gap-1">
          <span className="text-xs leading-4 font-medium text-muted-foreground">Active generation</span>
          <Tip text={active.id}>
            <span className="inline-flex items-center gap-2 font-mono text-base leading-5 font-medium">
              <StatusDot tone="success" />
              {shortGenerationId(active.id)}
            </span>
          </Tip>
        </div>
        <Fact label="Promoted">{active.promotedLabel}</Fact>
        <Fact label="Documents">{active.documents}</Fact>
        <Fact label="Chunks">{active.chunks}</Fact>
        <Fact label="Retrieval">{active.retrieval}</Fact>
      </div>
      {draft ? (
        <DraftRow
          busy={busy}
          draft={draft}
          onDiscard={onDiscard}
          onPromote={onPromote}
          onRerunChecks={onRerunChecks}
        />
      ) : null}
    </section>
  );
}
