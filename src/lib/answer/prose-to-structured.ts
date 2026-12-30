import {
  BRAIN_INVALID_CITATION,
  BRAIN_KNOWLEDGE_UNAVAILABLE,
  BRAIN_MUST_RETRIEVE,
  BRAIN_NOT_ENOUGH_EVIDENCE,
  attachLabelParagraphs,
  citedMarkerIndexes,
} from "../agent/host-grounding";
import {
  addSupportedCitations,
  asMarkdownTable,
  buildInsufficientEvidenceAnswer,
  copiesSourceLines,
  hasMarkdownTable,
  previousChunkPassages,
  tableRanges,
  tableRowCells,
  textSupportedByPassages,
  withoutEmptyTableColumns,
  withoutMarkers,
  withoutTableQuote,
  type CitedRetrievalResult,
  type GroundedAnswerParagraph,
  type StructuredGroundedAnswer,
} from "./contract";

const HOST_STRINGS = new Set([
  BRAIN_NOT_ENOUGH_EVIDENCE,
  BRAIN_KNOWLEDGE_UNAVAILABLE,
  BRAIN_MUST_RETRIEVE,
  BRAIN_INVALID_CITATION,
]);

export function structuredJsonFromGroundedProse(
  text: string,
  evidence: CitedRetrievalResult[],
): string {
  return JSON.stringify(structuredAnswerFromGroundedProse(text, evidence));
}

export function structuredAnswerFromGroundedProse(
  text: string,
  evidence: CitedRetrievalResult[],
): StructuredGroundedAnswer {
  const trimmed = text.trim();
  if (!trimmed || HOST_STRINGS.has(trimmed) || evidence.length === 0) {
    return buildInsufficientEvidenceAnswer();
  }
  const asJson = tryParseStructured(trimmed);
  if (asJson) {
    return asJson;
  }
  const valid = new Set(evidence.map((item) => item.citationLabel));
  const paragraphs = addSupportedCitations(
    joinSplitTables(
      attachLabelParagraphs(trimmed.split(/\n\s*\n/u).map((paragraph) => paragraph.trim()).filter(Boolean))
        .map((paragraph) => {
          const citations = [...new Set(citedMarkerIndexes(paragraph))]
            .map((label) => `[${label}]`)
            .filter((label) => valid.has(label));
          return { text: cleanParagraph(paragraph, citations, evidence), citations };
        })
        .filter((paragraph) => paragraph.text.length > 0),
      evidence,
    ),
    evidence,
  ).filter((paragraph) => paragraph.citations.length > 0);
  if (paragraphs.length === 0) {
    return buildInsufficientEvidenceAnswer();
  }
  return { answerType: "grounded", paragraphs };
}

function citedSources(citations: string[], evidence: CitedRetrievalResult[]) {
  const cited = evidence.filter((item) => citations.includes(item.citationLabel));
  return {
    passages: cited.flatMap((item) => [item.section, item.text]),
    texts: cited.map((item) => item.text),
    context: previousChunkPassages(cited, evidence),
  };
}

/**
 * A table keeps its rows on their own lines, and so do lines copied from a cited table without its header or
 * delimiter row: they become that table (`asMarkdownTable`). Lines copied from a list or from a table a PDF wrote as bare
 * lines stay lines (`copiesSourceLines`). Any other paragraph is one line.
 */
function cleanParagraph(text: string, citations: string[], evidence: CitedRetrievalResult[]): string {
  // A label on its own line under a table belongs to the paragraph, not to the table as one more row.
  const paragraph = withoutTableQuote(text)
    .split("\n")
    .filter((line) => withoutMarkers(line).trim() !== "")
    .join("\n");
  const lines = (block: string) =>
    block
      .split("\n")
      .map((line) => withoutMarkers(line).replace(/[ \t]+/g, " ").trim())
      .filter(Boolean)
      .join("\n");
  if (hasMarkdownTable(paragraph)) return lines(withoutEmptyTableColumns(paragraph));
  const { passages, texts, context } = citedSources(citations, evidence);
  if (paragraph.split("\n").every((line) => line.trim() === "" || line.includes("|"))) {
    return asMarkdownTable(paragraph, passages, context) ?? lines(paragraph);
  }
  if (copiesSourceLines(paragraph, texts)) return lines(paragraph);
  return withoutMarkers(paragraph).replace(/\s+/g, " ").trim();
}

/** The header line of a paragraph that is one table and nothing else, compared case-blind. */
function soleTableHeader(text: string): string | null {
  const lines = text.split("\n");
  const ranges = tableRanges(lines);
  if (ranges.length !== 1 || ranges[0][0] !== 0 || ranges[0][1] !== lines.length) return null;
  return tableRowCells(lines[0]).join("|").toLowerCase();
}

/**
 * Paragraphs that are tables under the same header, one after another, become one table: a model told to cite each
 * copied row in its own paragraph writes one small table per row. Rows already shown are not repeated. The joined
 * table must still be supported by the joined citations, or the paragraphs stay apart.
 */
function joinSplitTables(paragraphs: GroundedAnswerParagraph[], evidence: CitedRetrievalResult[]): GroundedAnswerParagraph[] {
  const joined: GroundedAnswerParagraph[] = [];
  for (const paragraph of paragraphs) {
    const last = joined.at(-1);
    const header = soleTableHeader(paragraph.text);
    if (last && header !== null && soleTableHeader(last.text) === header) {
      const shown = new Set(last.text.split("\n"));
      const rows = paragraph.text.split("\n").slice(2).filter((row) => !shown.has(row));
      const text = [last.text, ...rows].join("\n");
      const citations = [...new Set([...last.citations, ...paragraph.citations])];
      const { passages, context } = citedSources(citations, evidence);
      if (textSupportedByPassages(text, passages, context)) {
        joined[joined.length - 1] = { ...last, text, citations };
        continue;
      }
    }
    joined.push(paragraph);
  }
  return joined;
}

function tryParseStructured(raw: string): StructuredGroundedAnswer | null {
  try {
    const stripped = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
    const parsed: unknown = JSON.parse(stripped);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const record = parsed as { answerType?: unknown; paragraphs?: unknown };
    if (record.answerType !== "grounded" && record.answerType !== "insufficient_evidence") {
      return null;
    }
    if (!Array.isArray(record.paragraphs)) {
      return null;
    }
    return parsed as StructuredGroundedAnswer;
  } catch {
    return null;
  }
}
