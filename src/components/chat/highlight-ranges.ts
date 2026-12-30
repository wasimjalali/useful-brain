import { flatTableRanges } from "@/lib/answer/contract";
import { findRelianceSentences, hasTableRows } from "@/lib/answer/sentence-match";
import type { HighlightRange } from "@/lib/contracts/chat-view";

// Kept apart from answer-view.ts: the sentence matcher is only needed where a passage is drawn, and a blank chat's
// first load draws none.

const STOP_LENGTH = 4;

function contentWords(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((word) => word.length >= STOP_LENGTH);
}

/**
 * Sentences of a passage the answer relied on, found by word overlap with the
 * paragraphs that cite it. No overlap means no highlight, never a guess. A passage
 * with a table is matched row by row, as the reader matches it, and so are the lines of a table a PDF wrote without
 * columns: another table's rows often hold the same words.
 */
export function highlightRanges(chunkText: string, citingParagraphs: string[]): HighlightRange[] {
  if (!chunkText || citingParagraphs.length === 0) {
    return [];
  }
  if (hasTableRows(chunkText)) {
    const found = citingParagraphs.flatMap((paragraph) => findRelianceSentences(chunkText, paragraph));
    const unique = new Map(found.map((range) => [range.start, range]));
    return [...unique.values()].sort((a, b) => a.start - b.start);
  }
  const flatRows = citingParagraphs.map((paragraph) => flatTableRanges(paragraph, chunkText));
  if (flatRows.some((rows) => rows.length > 0)) {
    const others = citingParagraphs.filter((_, at) => flatRows[at].length === 0);
    const unique = new Map([...flatRows.flat(), ...highlightRanges(chunkText, others)].map((range) => [range.start, range]));
    return [...unique.values()].sort((a, b) => a.start - b.start);
  }
  const answerWords = new Set(contentWords(citingParagraphs.join(" ").replace(/\[\d+\]/g, " ")));
  const scored: Array<{ range: HighlightRange; score: number; words: number }> = [];
  for (const match of chunkText.matchAll(/[^.!?\n]+[.!?]*/g)) {
    const raw = match[0];
    const lead = raw.length - raw.trimStart().length;
    const sentence = raw.trim();
    const words = contentWords(sentence);
    if (!sentence || words.length === 0) {
      continue;
    }
    const hits = words.filter((word) => answerWords.has(word)).length;
    const start = (match.index ?? 0) + lead;
    scored.push({ range: { start, end: start + sentence.length }, score: hits / words.length, words: hits });
  }
  const strong = scored.filter((s) => s.score >= 0.6 && s.words >= 2);
  if (strong.length > 0) {
    return strong.map((s) => s.range);
  }
  const best = [...scored].sort((a, b) => b.score - a.score)[0];
  return best && best.score >= 0.4 && best.words >= 2 ? [best.range] : [];
}
