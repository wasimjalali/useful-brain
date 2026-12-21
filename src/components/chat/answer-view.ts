import type {
  AnswerParagraphView,
  CitedPassageView,
  HighlightRange,
  ReaderDocumentView,
  ReaderMarkView,
  ReaderSectionView,
  RetrievedPassageView,
  SourceRefView,
} from "@/lib/contracts/chat-view";
import type { ChatEvidenceRow } from "@/lib/contracts/chat";
import type { DocumentReaders, DocumentResponse } from "@/lib/contracts/library";
import { departmentLabel, roleLabel } from "@/lib/labels";
import { effectiveLabel } from "@/lib/library/mappers";
import { findRelianceSentences, hasTableRows } from "@/lib/answer/sentence-match";
import type { CitedRetrievalResult, GroundedAnswerResponse } from "@/lib/rag/grounded-answer";

import type { LiveParagraph } from "./live-turn";

/** "[3]" becomes 3. Anything else is not a citation label. */
export function labelNumber(label: string): number | null {
  const match = /^\[(\d+)\]$/.exec(label);
  return match ? Number(match[1]) : null;
}

type Results = GroundedAnswerResponse["retrieval"]["results"];

function isActionNote(paragraph: object): boolean {
  return (paragraph as { kind?: unknown }).kind === "action_note";
}

function resultByNumber(results: Results): Map<number, CitedRetrievalResult> {
  const byNumber = new Map<number, CitedRetrievalResult>();
  for (const result of results) {
    const n = labelNumber(result.citationLabel);
    if (n !== null && !byNumber.has(n)) {
      byNumber.set(n, result);
    }
  }
  return byNumber;
}

/** Catalog title when the stored snapshot has one, else the source name. */
function documentName(result: CitedRetrievalResult): string {
  return (result as ChatEvidenceRow).documentTitle ?? result.source;
}

/** Validated paragraphs. A citation that is not in the evidence snapshot never reaches a chip. */
export function paragraphViews(answer: GroundedAnswerResponse): AnswerParagraphView[] {
  const known = resultByNumber(answer.retrieval.results);
  return answer.structuredAnswer.paragraphs.map((paragraph) => {
    if (isActionNote(paragraph)) {
      return { text: paragraph.text, citations: [] };
    }
    const numbers = paragraph.citations
      .map(labelNumber)
      .filter((n): n is number => n !== null && known.has(n));
    return { text: paragraph.text, citations: [...new Set(numbers)] };
  });
}

const MARKERS = /\[\d+\]/g;
const ROW = /^\s*\|.*\|\s*$/;
const DELIMITER_ROW = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/**
 * A paragraph that is only table rows copied from a cited passage has no
 * header, so no Markdown engine can draw it as a table. When a cited passage
 * holds that row inside a table, the table's header goes above it.
 */
export function withTableHeader(text: string, passages: string[]): string {
  const rows = text.split("\n").filter((line) => line.trim() !== "");
  const bare = (line: string) => line.replace(MARKERS, "").trim();
  if (rows.length === 0 || !rows.every((row) => ROW.test(bare(row)) && !DELIMITER_ROW.test(bare(row)))) return text;
  for (const passage of passages) {
    const lines = passage.split("\n");
    const at = lines.findIndex((line) => line.trim() === bare(rows[0]));
    if (at < 0) continue;
    let start = at;
    while (start > 0 && ROW.test(lines[start - 1])) start -= 1;
    if (at > start + 1 && DELIMITER_ROW.test(lines[start + 1])) return `${lines[start].trim()}\n${lines[start + 1].trim()}\n${text}`;
  }
  return text;
}

/**
 * Paragraphs for display: the same validated citations, plus the number each
 * chip shows, and a copied table row under its table's header.
 */
export function paragraphDisplayViews(answer: GroundedAnswerResponse): AnswerParagraphView[] {
  const display = Object.fromEntries(displayNumbers(answer));
  const byNumber = resultByNumber(answer.retrieval.results);
  return paragraphViews(answer).map((paragraph) => {
    const passages = paragraph.citations.flatMap((n) => byNumber.get(n)?.text ?? []);
    return { ...paragraph, text: withTableHeader(paragraph.text, passages), display };
  });
}

/** Citation numbers the paragraphs rely on, in order of first citation. */
function citedNumbers(paragraphs: AnswerParagraphView[]): number[] {
  const order: number[] = [];
  for (const paragraph of paragraphs) {
    const valid = new Set(paragraph.citations);
    const inline = [...paragraph.text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])).filter((n) => valid.has(n));
    for (const n of [...inline, ...paragraph.citations]) {
      if (!order.includes(n)) order.push(n);
    }
  }
  return order;
}

/** Retrieval citation number to the 1, 2, ... shown to the reader. Presentation only. */
export function displayNumbers(answer: GroundedAnswerResponse): Map<number, number> {
  return numbering(paragraphViews(answer));
}

function numbering(paragraphs: AnswerParagraphView[]): Map<number, number> {
  return new Map(citedNumbers(paragraphs).map((n, index) => [n, index + 1]));
}

/**
 * Paragraphs shown before the answer is finished. The finished answer starts with them and numbers count by first
 * citation, so each chip already shows its final number.
 */
export function liveParagraphViews(paragraphs: LiveParagraph[]): AnswerParagraphView[] {
  const views = paragraphs.map(({ text, citations }) => ({
    text,
    citations: citations.map(labelNumber).filter((n): n is number => n !== null),
  }));
  const display = Object.fromEntries(numbering(views));
  return views.map((view) => ({ ...view, display }));
}

export function sourceRefs(answer: GroundedAnswerResponse): SourceRefView[] {
  const byNumber = resultByNumber(answer.retrieval.results);
  const display = displayNumbers(answer);
  return citedNumbers(paragraphViews(answer)).flatMap((n) => {
    const result = byNumber.get(n);
    return result
      ? [
          {
            n,
            display: display.get(n) ?? n,
            document: documentName(result),
            ...(result.documentId ? { documentId: result.documentId } : {}),
            section: result.section,
          },
        ]
      : [];
  });
}

const STOP_LENGTH = 4;

function contentWords(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((word) => word.length >= STOP_LENGTH);
}

/**
 * Sentences of a passage the answer relied on, found by word overlap with the
 * paragraphs that cite it. No overlap means no highlight, never a guess. A passage
 * with a table is matched row by row, as the reader matches it.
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

export function citedPassages(answer: GroundedAnswerResponse): CitedPassageView[] {
  const byNumber = resultByNumber(answer.retrieval.results);
  const paragraphs = paragraphViews(answer);
  const display = displayNumbers(answer);
  return citedNumbers(paragraphViews(answer)).flatMap((n) => {
    const result = byNumber.get(n);
    if (!result) {
      return [];
    }
    const citing = paragraphs.filter((p) => p.citations.includes(n)).map((p) => p.text);
    return [
      {
        n,
        display: display.get(n) ?? n,
        chunkId: result.chunkId,
        document: documentName(result),
        section: result.section,
        text: result.text,
        highlights: highlightRanges(result.text, citing),
      },
    ];
  });
}

export function retrievedPassages(
  answer: GroundedAnswerResponse,
  { isAdmin }: { isAdmin: boolean },
): RetrievedPassageView[] {
  const cited = new Set(citedNumbers(paragraphViews(answer)));
  return answer.retrieval.results.map((result) => {
    const n = labelNumber(result.citationLabel);
    return {
      rank: result.rank,
      chunkId: result.chunkId,
      documentId: result.documentId ?? null,
      document: documentName(result),
      section: result.section,
      cited: n !== null && cited.has(n),
      ...(isAdmin ? { rerankScore: result.rerankScore ?? null } : {}),
    };
  });
}

/** Document id behind citation `n`, from the frozen snapshot. */
export function documentIdForCitation(answer: GroundedAnswerResponse, n: number): string | null {
  return resultByNumber(answer.retrieval.results).get(n)?.documentId ?? null;
}

function listPhrase(names: string[], joiner: string): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} ${joiner} ${names[names.length - 1]}`;
}

function readerNames(readers: DocumentReaders): string[] {
  return readers.names.map(readers.kind === "roles" ? roleLabel : departmentLabel);
}

/** "only {phrase} can read it". */
export function readersPhrase(readers: DocumentReaders): string {
  if (readers.kind === "everyone") return "everyone";
  if (readers.kind === "private") return "its owner";
  return listPhrase(readerNames(readers), "and");
}

function readersLabel(readers: DocumentReaders): { label: string; everyone: boolean } {
  if (readers.kind === "everyone") return { label: "Everyone", everyone: true };
  if (readers.kind === "private") return { label: "Private", everyone: false };
  return { label: readerNames(readers).join(", "), everyone: false };
}

const NOT_SET = "Not set";

type SpanInput = NonNullable<DocumentResponse["spans"]>[number];

/** A section's text, whole (it is drawn as Markdown), with its relied-on spans clamped to it, in order. */
function sectionView(
  heading: string,
  text: string,
  spans: SpanInput[],
  display: Map<number, number>,
): ReaderSectionView {
  const marks: ReaderMarkView[] = spans
    .map((span) => ({ start: Math.max(0, span.start), end: Math.min(text.length, span.end), n: labelNumber(span.citation) }))
    .filter((span): span is { start: number; end: number; n: number } => span.end > span.start && span.n !== null)
    .sort((a, b) => a.start - b.start)
    .map(({ start, end, n }) => ({ start, end, citation: n, ...(display.has(n) ? { display: display.get(n) } : {}) }));
  return { heading, text, marks };
}

/** Reader view of a stored document, with the relied-on spans marked in place. */
export function readerFromDocument(
  doc: DocumentResponse,
  display: Map<number, number> = new Map(),
): { view: ReaderDocumentView; activeN: number | null } {
  const spans = doc.spans ?? [];
  const active = spans.find((span) => span.active);
  return {
    view: {
      title: doc.title,
      version: doc.version ?? NOT_SET,
      effective: effectiveLabel(doc.effectiveDate),
      readableBy: readersLabel(doc.readers),
      owner: doc.ownerDepartment ? departmentLabel(doc.ownerDepartment) : NOT_SET,
      fileName: doc.fileName,
      sections: doc.sections.map((section, index) =>
        sectionView(
          section.heading,
          section.text,
          spans.filter((span) => span.section === index),
          display,
        ),
      ),
    },
    activeN: active ? labelNumber(active.citation) : null,
  };
}

/**
 * How this answer's search ran: hybrid when any passage it read carries a vector score, else keyword only. An answer
 * can fall back to keyword search on a hybrid deployment (the vector search failed), so this reads the answer, not the
 * deployment.
 */
export function retrievalModeOf(answer: GroundedAnswerResponse): "hybrid" | "keyword" {
  return answer.retrieval.results.some((result) => typeof result.vectorScore === "number") ? "hybrid" : "keyword";
}
