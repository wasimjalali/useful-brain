"use client";

import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Markdown, type TextMark } from "@/components/markdown/markdown";
import type { AnswerParagraphView } from "@/lib/contracts/chat-view";

import { useRevealed } from "../reveal";
import { CitedNumber } from "./cited-number";

const MARKER = /\[(\d+)\]/g;
/** What ends bold or italics. After a space it wouldn't. */
const CLOSES_EMPHASIS = /^(?:[ \t]*\[\d+\])*(?:\*+|_+|~~)(?=[\s.,;:!?)\]'\u2019\u201d\u2013\u2014-]|$)/;

/**
 * A paragraph's words with its [n] markers taken out: a chip where each
 * validated one stood, or, with none inline, its citations after its last
 * words. A marker for a citation that isn't validated shows nothing.
 */
function paragraphMarks(paragraph: AnswerParagraphView): { text: string; marks: TextMark[]; trailing: number[] } {
  const valid = new Set(paragraph.citations);
  const marks: TextMark[] = [];
  let text = "";
  let cursor = 0;
  for (const match of paragraph.text.matchAll(MARKER)) {
    text += paragraph.text.slice(cursor, match.index);
    cursor = match.index + match[0].length;
    if (CLOSES_EMPHASIS.test(paragraph.text.slice(cursor))) text = text.trimEnd();
    const n = Number(match[1]);
    if (valid.has(n)) marks.push({ kind: "cite", at: text.length, n });
  }
  text += paragraph.text.slice(cursor);
  return { text, marks, trailing: marks.length > 0 ? [] : paragraph.citations };
}

/**
 * One paragraph, as Markdown (tables, lists, bold). `shown` is how many of
 * its characters to show while the answer reveals; a chip shows once the
 * words before it have, trailing chips once all of them have.
 */
function Paragraph({ paragraph, muted, live, shown }: { paragraph: AnswerParagraphView; muted: boolean; live: boolean; shown?: number }) {
  const { text, marks, trailing } = paragraphMarks(paragraph);
  const whole = shown === undefined || shown >= text.length;
  return (
    <Markdown
      className={muted ? "text-foreground-3" : "text-foreground"}
      look="answer"
      marks={marks}
      // Only a validated citation draws a chip.
      renderers={{
        cite: (n) => {
          if (!paragraph.citations.includes(n)) return null;
          const display = paragraph.display?.[n] ?? n;
          // Its passage comes with the finished answer: until then the number only sits in its place.
          return live ? <span className="ub-cite pointer-events-none" data-variant="sup">{display}</span> : <CitedNumber display={display} hidden={paragraph.hidden?.includes(n)} n={n} />;
        },
      }}
      shown={whole ? undefined : shown}
      text={text}
      trailing={whole ? trailing : []}
    />
  );
}

/**
 * The answer's paragraphs, each drawn as Markdown with inline citation chips
 * at validated [n] markers, else at its end. With `reveal` (an answer that
 * just arrived) the words show in a few quick steps in place, chips with them;
 * reduced motion and stored answers show all at once. `live`: the answer is
 * still being written and these are its first paragraphs, with numbers that
 * open nothing yet. `alreadyShown`: how many paragraphs the person read that
 * way, so only the rest reveals.
 */
export function AnswerText({
  paragraphs,
  muted = false,
  reveal = false,
  live = false,
  alreadyShown = 0,
}: {
  paragraphs: AnswerParagraphView[];
  muted?: boolean;
  reveal?: boolean;
  live?: boolean;
  alreadyShown?: number;
}) {
  const texts = paragraphs.map((paragraph) => paragraphMarks(paragraph).text);
  const { shown, done } = useRevealed(texts.join("\n\n"), reveal, texts.slice(0, alreadyShown).join("\n\n").length);
  // Where each paragraph's words start in the joined text (paragraphs are joined by a blank line).
  const starts = texts.map((_, index) =>
    texts.slice(0, index).reduce((sum, text) => sum + text.length + 2, 0),
  );
  // The answer's own message: a ghost bubble (no fill, no padding), so the text sits on the page.
  return (
    <Bubble aria-busy={(live && reveal) || !done ? true : undefined} variant="ghost">
      <BubbleContent className="flex flex-col gap-3 overflow-visible border-0">
        {paragraphs.map((paragraph, index) => {
          const own = shown - starts[index];
          if (own <= 0 && index > 0) return null;
          return <Paragraph key={index} live={live} muted={muted} paragraph={paragraph} shown={done ? undefined : Math.max(0, own)} />;
        })}
      </BubbleContent>
    </Bubble>
  );
}
