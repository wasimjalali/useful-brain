import type { ReaderDocumentView, ReaderMarkView, ReaderSectionView } from "@/lib/contracts/chat-view";
import type { DocumentReaders, DocumentResponse } from "@/lib/contracts/library";
import { departmentLabel, roleLabel } from "@/lib/labels";
import { isReviewOverdue } from "@/lib/document-dates";
import { effectiveLabel } from "@/lib/library/mappers";

import { labelNumber } from "./answer-view";

// Kept apart from answer-view.ts: only an opened document needs this, so chat-view.tsx fetches it with the document.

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

/**
 * The effective date the reader shows: the cited version's when it was opened from an answer. When the live version,
 * whose text the reader shows, has another, both are told apart.
 */
function effectiveView({
  effectiveDate: live,
  citedDates,
}: DocumentResponse): Pick<ReaderDocumentView, "effective" | "effectiveNow"> {
  if (!citedDates || citedDates.effectiveDate === live) {
    return { effective: effectiveLabel(live) };
  }
  return { effective: `${effectiveLabel(citedDates.effectiveDate)} when answered`, effectiveNow: effectiveLabel(live) };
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
      ...effectiveView(doc),
      reviewBy: effectiveLabel(doc.reviewBy),
      reviewOverdue: isReviewOverdue(doc.reviewBy),
      readableBy: readersLabel(doc.readers),
      owner: doc.ownerDepartment ? departmentLabel(doc.ownerDepartment) : NOT_SET,
      fileName: doc.fileName,
      ...(doc.hasOriginal ? { originalHref: `/api/documents/${encodeURIComponent(doc.id)}/original` } : {}),
      chunkCount: doc.chunkCount,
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
