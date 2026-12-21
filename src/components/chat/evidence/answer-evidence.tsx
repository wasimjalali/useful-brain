"use client";

import { useMemo, type ComponentProps } from "react";

import type { CitedPassage } from "../answer-view";
import { highlightRanges } from "../highlight-ranges";
import { EvidencePanel } from "./evidence-panel";

/** The evidence panel for an answer: finds the sentences each cited passage was relied on for, then draws it. */
export function AnswerEvidence({
  cited,
  ...props
}: Omit<ComponentProps<typeof EvidencePanel>, "cited"> & { cited: CitedPassage[] }) {
  const passages = useMemo(
    () => cited.map(({ citing, ...passage }) => ({ ...passage, highlights: highlightRanges(passage.text, citing) })),
    [cited],
  );
  return <EvidencePanel {...props} cited={passages} />;
}
