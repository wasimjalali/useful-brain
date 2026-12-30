import type {
  AnswerParagraphView,
  CitedPassageView,
  RetrievedPassageView,
  SourceRefView,
} from "@/lib/contracts/chat-view";
import type { ChatEvidenceRow } from "@/lib/contracts/chat";
import { isReviewOverdue } from "@/lib/document-dates";
import { effectiveLabel } from "@/lib/library/mappers";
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

/**
 * What stands in a hidden source's place. A lost document and a deleted one look the same; one whose access couldn't be
 * checked says that instead, since nothing may be lost.
 */
export const HIDDEN_SOURCE = {
  lost: "You can't read this source any more",
  unchecked: "We couldn't check this source. Reload to try again.",
} as const;

/** The sentence for a hidden source, else null. */
function hiddenSentence(result: CitedRetrievalResult): string | null {
  const { hidden } = result as ChatEvidenceRow;
  return hidden ? HIDDEN_SOURCE[hidden] : null;
}

const isHidden = (result: CitedRetrievalResult) => hiddenSentence(result) !== null;

/** Catalog title when the stored snapshot has one, else the source name. */
function documentName(result: CitedRetrievalResult): string {
  return hiddenSentence(result) ?? (result as ChatEvidenceRow).documentTitle ?? result.source;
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
 * holds that row inside a table, the table's header goes above it. `hidden`: a cited source is hidden, so a row no other
 * passage has came from it, and gets an empty header: still a table, in the answer's own words.
 */
export function withTableHeader(text: string, passages: string[], hidden = false): string {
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
  if (!hidden || passages.some((passage) => passage.includes(bare(rows[0])))) return text;
  // One cell between each two pipes, not counting an escaped one.
  const columns = Math.max(...rows.map((row) => bare(row).split(/(?<!\\)\|/).length - 2));
  const line = (cell: string) => `|${` ${cell} |`.repeat(columns)}`;
  return `${line("")}\n${line("---")}\n${text}`;
}

/**
 * Paragraphs for display: the same validated citations, plus the number each
 * chip shows, and a copied table row under its table's header.
 */
export function paragraphDisplayViews(answer: GroundedAnswerResponse): AnswerParagraphView[] {
  const display = Object.fromEntries(displayNumbers(answer));
  const byNumber = resultByNumber(answer.retrieval.results);
  const hidden = Object.fromEntries([...byNumber].flatMap(([n, result]) => hiddenSentence(result) ? [[n, hiddenSentence(result)!]] : []));
  return paragraphViews(answer).map((paragraph) => {
    const passages = paragraph.citations.flatMap((n) => byNumber.get(n)?.text ?? []);
    const text = withTableHeader(paragraph.text, passages, paragraph.citations.some((n) => n in hidden));
    return { ...paragraph, text, display, ...(Object.keys(hidden).length > 0 ? { hidden } : {}) };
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
            ...(isHidden(result) ? { hidden: true as const } : {}),
          },
        ]
      : [];
  });
}

/** A cited passage and the paragraphs that cite it, from which highlight-ranges.ts finds the sentences relied on. */
export type CitedPassage = Omit<CitedPassageView, "highlights"> & {
  citing: string[];
  /** "Effective 9 Jan 2026" for the cited version; null when it has no date the reader may see. */
  effective: string | null;
  /** The document is past its Review by date. */
  reviewOverdue: boolean;
};

export function citedPassages(answer: GroundedAnswerResponse): CitedPassage[] {
  const byNumber = resultByNumber(answer.retrieval.results);
  const paragraphs = paragraphViews(answer);
  // The host's own sum quotes nothing; the paragraphs above it are what its figures were read from.
  const quoting = paragraphs.filter((_, at) => answer.structuredAnswer.paragraphs[at].kind !== "worked_out");
  const display = displayNumbers(answer);
  return citedNumbers(paragraphs).flatMap((n) => {
    const result = byNumber.get(n);
    if (!result) {
      return [];
    }
    const { effectiveDate, reviewBy } = result as ChatEvidenceRow;
    return [
      {
        n,
        display: display.get(n) ?? n,
        chunkId: result.chunkId,
        document: documentName(result),
        section: result.section,
        text: result.text,
        effective: effectiveDate ? `Effective ${effectiveLabel(effectiveDate)}` : null,
        reviewOverdue: isReviewOverdue(reviewBy ?? null),
        citing: quoting.filter((p) => p.citations.includes(n)).map((p) => p.text),
        ...(isHidden(result) ? { hidden: true as const } : {}),
      },
    ];
  });
}

/** What the search read, without the sources the person can't read any more. */
export function retrievedPassages(
  answer: GroundedAnswerResponse,
  { isAdmin }: { isAdmin: boolean },
): RetrievedPassageView[] {
  const cited = new Set(citedNumbers(paragraphViews(answer)));
  return answer.retrieval.results.filter((result) => !isHidden(result)).map((result) => {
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

/**
 * How this answer's search ran: hybrid when any passage it read carries a vector score, else keyword only. An answer
 * can fall back to keyword search on a hybrid deployment (the vector search failed), so this reads the answer, not the
 * deployment.
 */
export function retrievalModeOf(answer: GroundedAnswerResponse): "hybrid" | "keyword" {
  return answer.retrieval.results.some((result) => typeof result.vectorScore === "number") ? "hybrid" : "keyword";
}

export function retrievalModeLabel(mode: "hybrid" | "keyword"): string {
  return mode === "hybrid" ? "Hybrid search" : "Keyword search";
}
