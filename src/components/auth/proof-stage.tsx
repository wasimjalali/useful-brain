import type { ReactNode } from "react";

import { CitationChip } from "@/ui/citation-chip";
import { Highlight } from "@/ui/highlight";

/** What the stage beside sign-in shows: a claim, and the passage it rests on. */
type Proof = { claim: string; document: string; section: string; passage: ReactNode };

/** An answer from our made-up company's documents. */
const SAMPLE: Proof = {
  claim: "You get 18 weeks of parental leave at full base pay, and you can split it into up to two blocks",
  document: "Parental Leave Policy",
  section: "Leave Entitlement",
  passage: (
    <>
      Each eligible parent receives 18 weeks of parental leave at full base pay.{" "}
      <Highlight active>Leave can be taken in one block or split into up to 2 blocks.</Highlight> Parental leave cannot
      be carried over to a later year.
    </>
  ),
};

/** The same look on a company's own install, which has no documents we know: what's true of every answer there. */
const ANY_COMPANY: Proof = {
  claim: "You can check an answer against the words it came from",
  document: "How answers work",
  section: "Citations",
  passage: (
    <>
      Answers use only the documents you can read.{" "}
      <Highlight active>A number beside each statement opens the passage behind it.</Highlight> When the documents
      don&apos;t cover a question, the answer says so.
    </>
  ),
};

export function ProofStage({ sample }: { sample: boolean }) {
  const { claim, document, section, passage } = sample ? SAMPLE : ANY_COMPANY;
  return (
    <div
      aria-hidden="true"
      className="m-2.5 ml-0 hidden min-w-0 flex-1 flex-col justify-center rounded-stage bg-card px-24 shadow-[0_0_0_1px_var(--app-edge),var(--app-shadow-stage)] lg:flex"
    >
      <div className="flex max-w-[620px] flex-col gap-7">
        <p className="text-[15px] leading-6 text-foreground">
          {claim} <CitationChip active n={1} tabIndex={-1} />.
        </p>
        <div className="flex flex-col gap-3 pl-5 shadow-[inset_1px_0_0_var(--border-strong)]">
          <div className="flex items-center gap-2 text-[13px]">
            <span className="font-medium">{document}</span>
            <span className="text-muted-foreground">{section}</span>
          </div>
          <p className="text-[20px] leading-[34px] tracking-[-0.01em] text-foreground-3">{passage}</p>
        </div>
      </div>
    </div>
  );
}
