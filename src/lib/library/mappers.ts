import { departmentLabel, roleLabel } from "@/lib/labels";
import type { DocumentReaders, LibraryDocument } from "@/lib/contracts/library";
import type { LibraryChipView, LibraryRowView } from "@/lib/contracts/library-view";

const NO_DEPARTMENT = "General";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A catalog date as "9 Jan 2026". A value that isn't an ISO date shows as stored; none says "Not set". */
export function effectiveLabel(date: string | null): string {
  const match = date ? /^(\d{4})-(\d{2})-(\d{2})/.exec(date) : null;
  if (!match) return date ?? "Not set";
  return `${Number(match[3])} ${MONTHS[Number(match[2]) - 1] ?? match[2]} ${match[1]}`;
}

export function readersLabel(readers: DocumentReaders): string {
  switch (readers.kind) {
    case "everyone":
      return "Everyone";
    case "private":
      return "Only you";
    case "roles":
      return readers.names.map(roleLabel).join(", ");
    default:
      return readers.names.map(departmentLabel).join(", ");
  }
}

function departmentOf(document: LibraryDocument): string {
  return document.department ? departmentLabel(document.department) : NO_DEPARTMENT;
}

export function filterDocuments(documents: LibraryDocument[], query: string): LibraryDocument[] {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return documents;
  }
  return documents.filter(
    (document) =>
      document.title.toLowerCase().includes(needle) ||
      document.headings.some((heading) => heading.toLowerCase().includes(needle)),
  );
}

/** Chips and counts come from the set passed in, so they follow the query. */
export function buildChips(documents: LibraryDocument[]): LibraryChipView[] {
  const counts = new Map<string, number>();
  for (const document of documents) {
    const department = departmentOf(document);
    counts.set(department, (counts.get(department) ?? 0) + 1);
  }
  return [
    { label: "All", count: documents.length },
    ...[...counts.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([label, count]) => ({ label, count })),
  ];
}

export function toRows(documents: LibraryDocument[], department: string): LibraryRowView[] {
  return documents
    .filter((document) => department === "All" || departmentOf(document) === department)
    .map((document) => ({
      id: document.id,
      title: document.title,
      readers: readersLabel(document.readers),
      effective: effectiveLabel(document.effectiveDate),
    }));
}
