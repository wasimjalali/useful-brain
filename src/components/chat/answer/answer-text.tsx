"use client";

import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Markdown, type TextMark } from "@/components/markdown/markdown";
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
function Paragraph({ paragraph, muted, shown }: { paragraph: AnswerParagraphView; muted: boolean; shown?: number }) {
  const { text, marks, trailing } = paragraphMarks(paragraph);
  const whole = shown === undefined || shown >= text.length;
  return (
    <Markdown
      className={muted ? "text-foreground-3" : "text-foreground"}
      look="answer"
      marks={marks}
      // Only a validated citation draws a chip.
      renderers={{ cite: (n) => (paragraph.citations.includes(n) ? <LinkedChip display={paragraph.display?.[n] ?? n} n={n} /> : null) }}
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
 * reduced motion and stored answers show all at once.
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
  const texts = paragraphs.map((paragraph) => paragraphMarks(paragraph).text);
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
          return <Paragraph key={index} muted={muted} paragraph={paragraph} shown={done ? undefined : Math.max(0, own)} />;
        })}
      </BubbleContent>
    </Bubble>
  );
}
