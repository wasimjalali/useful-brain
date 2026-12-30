"use client";

import type { AnswerParagraphView } from "@/lib/contracts/chat-view";

import { AnswerText } from "./answer/answer-text";
import { formatRecordRows } from "./record-rows";

type Answer = { retrieval: { results: Array<{ citationLabel: string; text: string }> } };

/** An answer's paragraphs, with any spreadsheet rows in them as labels and values. */
export function RecordAnswerText({
  answer,
  paragraphs,
  alreadyShown = 0,
  reveal,
}: {
  answer: Answer;
  paragraphs: AnswerParagraphView[];
  alreadyShown?: number;
  reveal?: boolean;
}) {
  const passages = new Map(answer.retrieval.results.map((r) => [Number(r.citationLabel.slice(1, -1)), r.text]));
  const shown = formatRecordRows(paragraphs, passages, alreadyShown);
  return <AnswerText alreadyShown={shown.seen} paragraphs={shown.paragraphs} reveal={reveal} />;
}
