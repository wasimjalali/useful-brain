"use client";

import { Fragment } from "react";

import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { CitationChip } from "@/ui/citation-chip";
import type { AnswerParagraphView } from "@/lib/contracts/chat-view";

import { useCitationBinding } from "../evidence/citation-link";

function LinkedChip({ n, display }: { n: number; display: number }) {
  const { active, onHover, onClick } = useCitationBinding(n);
  return (
    <CitationChip active={active} data-opens-evidence="true" n={display} onClick={onClick} onHover={onHover} />
  );
}

const MARKER = /\[(\d+)\]/g;

function Paragraph({ paragraph, muted }: { paragraph: AnswerParagraphView; muted: boolean }) {
  const valid = new Set(paragraph.citations);
  const parts = paragraph.text.split(MARKER);
  // split with one capture group alternates: text, number, text, number, ...
  const hasInline = parts.some((part, index) => index % 2 === 1 && valid.has(Number(part)));

  return (
    <p className={`m-0 text-[15px] leading-6 ${muted ? "text-foreground-3" : "text-foreground"}`}>
      {parts.map((part, index) => {
        if (index % 2 === 0) {
          return <Fragment key={index}>{part}</Fragment>;
        }
        const n = Number(part);
        return valid.has(n) ? <LinkedChip display={paragraph.display?.[n] ?? n} key={index} n={n} /> : null;
      })}
      {hasInline
        ? null
        : paragraph.citations.map((n) => (
            <Fragment key={n}>
              {" "}
              <LinkedChip display={paragraph.display?.[n] ?? n} n={n} />
            </Fragment>
          ))}
    </p>
  );
}

/** Paragraphs with inline citation chips at validated [n] markers, else at paragraph end. */
export function AnswerText({
  paragraphs,
  muted = false,
}: {
  paragraphs: AnswerParagraphView[];
  muted?: boolean;
}) {
  // The answer's own message: a ghost bubble (no fill, no padding), so the text sits on the page.
  return (
    <Bubble variant="ghost">
      <BubbleContent className="flex flex-col gap-3 overflow-visible border-0">
        {paragraphs.map((paragraph, index) => (
          <Paragraph key={index} muted={muted} paragraph={paragraph} />
        ))}
      </BubbleContent>
    </Bubble>
  );
}
