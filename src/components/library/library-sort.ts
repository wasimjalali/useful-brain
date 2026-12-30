import type { LibraryDocument } from "@/lib/contracts/library";

export type LibrarySort = {
  key: "title" | "effective";
  direction: "asc" | "desc";
};

export const DEFAULT_LIBRARY_SORT: LibrarySort = { key: "title", direction: "asc" };

/** Clicking the sorted column flips it; another starts at its natural order: titles A to Z, dates newest first. */
export function nextLibrarySort(sort: LibrarySort | null, key: LibrarySort["key"]): LibrarySort {
  if (sort?.key === key) return { key, direction: sort.direction === "asc" ? "desc" : "asc" };
  return { key, direction: key === "title" ? "asc" : "desc" };
}

/** Orders documents by title or effective date. A document with no effective date stays last in either direction. */
export function sortLibraryDocuments(documents: LibraryDocument[], sort: LibrarySort): LibraryDocument[] {
  const order = sort.direction === "asc" ? 1 : -1;
  return [...documents].sort((a, b) => {
    if (sort.key === "title") return a.title.localeCompare(b.title, "en") * order;
    if (a.effectiveDate === null || b.effectiveDate === null) {
      if (a.effectiveDate === null && b.effectiveDate === null) return 0;
      return a.effectiveDate === null ? 1 : -1;
    }
    if (a.effectiveDate === b.effectiveDate) return 0;
    return (a.effectiveDate < b.effectiveDate ? -1 : 1) * order;
  });
}
