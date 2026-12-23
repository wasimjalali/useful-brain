import { adminChangeSentence } from "@/lib/admin-change-sentence";
import { parseBoundedId } from "@/lib/cf/bounded-id";
import { CHANGE_KINDS, type AdminChangesResponse, type ChangeKind, type ChangePerson } from "@/lib/contracts/admin-changes";

export type ActivityViewName = "questions" | "changes";

export type ChangeFilters = { kind: ChangeKind | "all"; person: string | null };
export type ChangeRowView = { id: string; createdAt: number; sentence: string };
export type ChangesPage = { rows: ChangeRowView[]; people: ChangePerson[]; nextCursor: string | null };

export const ALL_CHANGES: ChangeFilters = { kind: "all", person: null };

export const CHANGE_KIND_LABEL: Record<ChangeFilters["kind"], string> = {
  all: "All",
  documents: "Documents",
  people: "People",
  settings: "Settings",
};

type Param = string | string[] | null | undefined;

export function parseActivityView(value: Param): ActivityViewName {
  return value === "changes" ? "changes" : "questions";
}

/** The filters a link names. Anything Brain would refuse shows everything instead. */
export function parseChangeFilters({ kind, person }: { kind?: Param; person?: Param }): ChangeFilters {
  let id: string | null = null;
  try {
    id = parseBoundedId(person, "person id");
  } catch {
    // Not an id, so not a filter.
  }
  return { kind: CHANGE_KINDS.find((known) => known === kind) ?? "all", person: id };
}

export function changesHref({ kind, person }: ChangeFilters): string {
  const query = new URLSearchParams({ view: "changes" });
  if (kind !== "all") query.set("kind", kind);
  if (person) query.set("person", person);
  return `/admin/activity?${query}`;
}

export function mapChanges(response: AdminChangesResponse): ChangesPage {
  return {
    rows: response.changes.map((change) => ({ id: change.id, createdAt: change.at, sentence: adminChangeSentence(change) })),
    people: response.people,
    nextCursor: response.nextCursor,
  };
}
