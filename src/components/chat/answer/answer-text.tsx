"use client";

import { Fragment, type ReactNode } from "react";

import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { CitationChip } from "@/ui/citation-chip";
import type { AnswerParagraphView } from "@/lib/contracts/chat-view";

import { useCitationBinding } from "../evidence/citation-link";
import { useRevealed } from "../reveal";

function LinkedChip({ n, display }: { n: number; display: number }) {
  const { active, onHover, onClick } = useCitationBinding(n);
  return (
    <CitationChip active={active} data-opens-evidence="true" n={display} onClick={onClick} onHover={onHover} />
  );
}

const MARKER = /\[(\d+)\]/g;

/** The words of a paragraph, markers left out: what the reveal counts. */
function plainText(paragraph: AnswerParagraphView): string {
  return paragraph.text
    .split(MARKER)
    .filter((_, index) => index % 2 === 0)
    .join("");
}

/**
 * One paragraph. `shown` is how many of its plain-text characters to show
 * (all of them unless the answer is revealing); a chip shows once the words
 * before it have.
 */
function Paragraph({
  paragraph,
  muted,
  shown = Number.POSITIVE_INFINITY,
}: {
  paragraph: AnswerParagraphView;
  muted: boolean;
  shown?: number;
}) {
  const valid = new Set(paragraph.citations);
  const parts = paragraph.text.split(MARKER);
  // split with one capture group alternates: text, number, text, number, ...
  const hasInline = parts.some((part, index) => index % 2 === 1 && valid.has(Number(part)));
  const nodes: ReactNode[] = [];
  let left = shown;
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    if (index % 2 === 0) {
      nodes.push(<Fragment key={index}>{part.slice(0, Math.max(0, left))}</Fragment>);
      left -= part.length;
      continue;
    }
    const n = Number(part);
    if (valid.has(n) && left >= 0) nodes.push(<LinkedChip display={paragraph.display?.[n] ?? n} key={index} n={n} />);
  }

  return (
    <p className={`m-0 text-[15px] leading-6 ${muted ? "text-foreground-3" : "text-foreground"}`}>
      {nodes}
      {hasInline || left < 0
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

/**
 * Paragraphs with inline citation chips at validated [n] markers, else at
 * paragraph end. With `reveal` (an answer that just arrived) the words show a
 * few at a time in place, chips with them; reduced motion and stored answers
 * show all at once.
 */
export function AnswerText({
  paragraphs,
  muted = false,
  reveal = false,
}: {
  paragraphs: AnswerParagraphView[];
  muted?: boolean;
  reveal?: boolean;
}) {
  const texts = paragraphs.map(plainText);
  const { shown, done } = useRevealed(texts.join("\n\n"), reveal);
  // Where each paragraph's words start in the joined text (paragraphs are joined by a blank line).
  const starts = texts.map((_, index) =>
    texts.slice(0, index).reduce((sum, text) => sum + text.length + 2, 0),
  );
  // The answer's own message: a ghost bubble (no fill, no padding), so the text sits on the page.
  return (
    <Bubble aria-busy={done ? undefined : true} variant="ghost">
      <BubbleContent className="flex flex-col gap-3 overflow-visible border-0">
        {paragraphs.map((paragraph, index) => {
          const own = shown - starts[index];
          if (own <= 0 && index > 0) return null;
          return <Paragraph key={index} muted={muted} paragraph={paragraph} shown={own} />;
        })}
      </BubbleContent>
    </Bubble>
  );
}
