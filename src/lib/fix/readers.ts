import type { DocumentReaders } from "../contracts/library";
import type { UploadReaders } from "../contracts/sources";

/** How many of these people could read a document with these readers. */
export function reachOf(readers: UploadReaders, people: { roles: string[]; departments: string[] }[]): number {
  if (readers.kind === "everyone") {
    return people.length;
  }
  return people.filter((person) => (readers.kind === "roles" ? person.roles : person.departments).some((name) => readers.names.includes(name))).length;
}

/** Whether people who can't read the source could read a document with these readers, or it can't be ruled out. */
export function reachesPast(readers: UploadReaders, source: DocumentReaders): boolean {
  if (source.kind === "everyone") {
    return false;
  }
  return readers.kind !== source.kind || readers.names.some((name) => !source.names.includes(name));
}

/** The readers to start from: a restricted source's own, so a new document never opens it up unnoticed. */
export function startingReaders(sources: { readers: DocumentReaders }[]): UploadReaders {
  const restricted = sources.find(({ readers }) => readers.kind === "departments" || readers.kind === "roles")?.readers;
  return restricted ? ({ kind: restricted.kind, names: restricted.names } as UploadReaders) : { kind: "everyone" };
}
