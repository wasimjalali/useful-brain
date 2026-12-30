"use client";

import { useEffect, useReducer } from "react";

import type { AnswerParagraphView } from "@/lib/contracts/chat-view";

import { AnswerText } from "./answer/answer-text";
import type { formatRecordRows } from "./record-rows";

// The row formatter loads after the page (the saved chat's first load has no room for it): warmLateParts fetches it
// early, and an answer that might hold rows asks for it if it isn't in yet, showing them as stored until then.

let format: typeof formatRecordRows | undefined;

export async function loadRecordRows(): Promise<void> {
  format ??= (await import("./record-rows")).formatRecordRows;
}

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
  const [, loaded] = useReducer((n: number) => n + 1, 0);
  const rows = paragraphs.some(({ text }) => text.includes("; "));
  useEffect(() => {
    if (rows) {
      loadRecordRows().then(loaded, (error: unknown) => console.warn("Useful Brain: the row formatter didn't load.", error));
    }
  }, [rows]);
  const shown =
    rows && format
      ? format(paragraphs, new Map(answer.retrieval.results.map((r) => [Number(r.citationLabel.slice(1, -1)), r.text])), alreadyShown)
      : { paragraphs, seen: alreadyShown };
  return <AnswerText alreadyShown={shown.seen} paragraphs={shown.paragraphs} reveal={reveal} />;
}
