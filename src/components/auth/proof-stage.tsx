import { CitationChip } from "@/ui/citation-chip";
import { Highlight } from "@/ui/highlight";

export function ProofStage() {
  return (
    <div
      aria-hidden="true"
      className="m-2.5 ml-0 hidden min-w-0 flex-1 flex-col justify-center rounded-stage bg-card px-24 shadow-[0_0_0_1px_var(--app-edge),var(--app-shadow-stage)] lg:flex"
    >
      <div className="flex max-w-[620px] flex-col gap-7">
        <p className="text-[15px] leading-6 text-foreground">
          You get 18 weeks of parental leave at full base pay, and you can split it into up to two blocks{" "}
          <CitationChip active n={1} tabIndex={-1} />.
        </p>
        <div className="flex flex-col gap-3 pl-5 shadow-[inset_1px_0_0_var(--border-strong)]">
          <div className="flex items-center gap-2 text-[13px]">
            <span className="font-medium">Parental Leave Policy</span>
            <span className="text-muted-foreground">Leave Entitlement</span>
          </div>
          <p className="text-[20px] leading-[34px] tracking-[-0.01em] text-foreground-3">
            Each eligible parent receives 18 weeks of parental leave at full base pay.{" "}
            <Highlight active>Leave can be taken in one block or split into up to 2 blocks.</Highlight> Parental
            leave cannot be carried over to a later year.
          </p>
        </div>
      </div>
    </div>
  );
}
