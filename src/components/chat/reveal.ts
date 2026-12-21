"use client";

import { useEffect, useState } from "react";

/** How often more words show, and the fewest words in a step. */
const TICK_MS = 50;
const MIN_WORDS = 3;
/**
 * However long the answer, it is all shown within this many steps (the first
 * at once, then about 150 ms): the answer is already finished and checked, so
 * the reveal only softens its entrance and never holds it back.
 */
export const MAX_STEPS = 4;

const WORD = /\S+\s*/g;

/** The end of the first whole word (with its trailing space) at or after `from`, or the end of the text. */
function wordEnd(text: string, from: number): number {
  const re = new RegExp(WORD.source, "g");
  re.lastIndex = from;
  const match = re.exec(text);
  return match ? match.index + match[0].length : text.length;
}

/**
 * How many characters of `text` to show after `shown`: a few more whole
 * words. The step size comes from the whole word count, so any answer is
 * fully shown within MAX_STEPS steps.
 */
export function nextShown(text: string, shown: number): number {
  if (shown >= text.length) return text.length;
  const total = text.match(WORD)?.length ?? 0;
  if (total === 0) return text.length;
  const take = Math.max(MIN_WORDS, Math.ceil(total / MAX_STEPS));
  let n = shown;
  for (let i = 0; i < take && n < text.length; i += 1) n = wordEnd(text, n);
  return n;
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

/**
 * The part of `total` characters to show. An answer that arrives while the
 * person watches (`animate`) shows in a few quick steps, the first words at once; a
 * stored answer, a reopened chat and anyone who asks for reduced motion get
 * all of it at once. Decided once, when the answer first shows; once started
 * it runs to the end. `text` is the plain text the words are counted in, and
 * `from` how much of it the person has already read: that part never plays
 * again.
 */
export function useRevealed(text: string, animate: boolean, from = 0): { shown: number; done: boolean } {
  const [reveals] = useState(() => animate && !prefersReducedMotion());
  const [n, setN] = useState(() => (reveals ? nextShown(text, from) : text.length));
  const shown = reveals ? Math.min(n, text.length) : text.length;
  const done = shown >= text.length;
  useEffect(() => {
    if (done) return;
    const timer = setTimeout(() => setN((current) => nextShown(text, current)), TICK_MS);
    return () => clearTimeout(timer);
  }, [done, shown, text]);
  return { shown, done };
}
