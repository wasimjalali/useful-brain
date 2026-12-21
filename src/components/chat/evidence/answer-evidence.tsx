"use client";

import { useMemo, type ComponentProps } from "react";

import type { GroundedAnswerResponse } from "@/lib/rag/grounded-answer";

import { citedPassages, retrievalModeLabel, retrievalModeOf, retrievedPassages } from "../answer-view";
import { highlightRanges } from "../highlight-ranges";
import { EvidencePanel } from "./evidence-panel";

type PanelProps = ComponentProps<typeof EvidencePanel>;

/** The evidence panel for one answer: its cited passages, each with the sentences it was relied on for, and its search. */
export function AnswerEvidence({
  answer,
  retrievalMode,
  ...props
}: Omit<PanelProps, "cited" | "retrieved" | "generation" | "retrievalMode"> & {
  answer: GroundedAnswerResponse | null;
  /** How the workspace searches now, for when there's no answer to read it from. */
  retrievalMode: "hybrid" | "keyword";
}) {
  const { isAdmin } = props;
  const cited = useMemo(
    () =>
      (answer ? citedPassages(answer) : []).map(({ citing, ...passage }) => ({
        ...passage,
        highlights: highlightRanges(passage.text, citing),
      })),
    [answer],
  );
  const retrieved = useMemo(() => (answer ? retrievedPassages(answer, { isAdmin }) : []), [answer, isAdmin]);
  return (
    <EvidencePanel
      {...props}
      cited={cited}
      generation={answer?.corpusGenerationId ?? undefined}
      retrievalMode={retrievalModeLabel(answer ? retrievalModeOf(answer) : retrievalMode)}
      retrieved={retrieved}
    />
  );
}
