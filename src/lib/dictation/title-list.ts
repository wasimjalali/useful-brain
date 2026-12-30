// The documents this person can read, by id and title: dictation puts titles right with them (titles.ts), and the
// composer's list picks one to ask about (document-picker.tsx). They come from the Library's own access-checked list,
// stay in this tab's memory and go when who's asking changes (app-shell.tsx). In every page's first load, so what uses
// them isn't imported here.

export type ReadableDocument = { id: string; title: string };

/** The list couldn't be read. `status` is what the server answered. */
export class DocumentListError extends Error {
  constructor(readonly status: number) {
    super(`The list of readable documents answered ${status}.`);
  }
}

const FRESH_MS = 10 * 60_000;
const NONE: readonly string[] = [];

let documents: readonly ReadableDocument[] | null = null;
let titles = NONE;
let readAt = 0;
let reading: Promise<readonly ReadableDocument[]> | null = null;
/** Goes up when the list is dropped, so an answer for the last person never lands. */
let asker = 0;

async function fetchDocuments(): Promise<readonly ReadableDocument[]> {
  const askedBy = asker;
  const response = await fetch("/api/library/titles");
  if (!response.ok) throw new DocumentListError(response.status);
  const answer = (await response.json()) as { documents: ReadableDocument[] };
  if (askedBy !== asker) throw new Error("Who's asking changed while the list of documents was read.");
  documents = answer.documents;
  titles = documents.map(({ title }) => title);
  readAt = Date.now();
  return documents;
}

/** The list, read again when it's older than `maxAgeMs`. One read at a time. Rejects when it can't be read. */
export async function readDocuments(maxAgeMs = FRESH_MS): Promise<readonly ReadableDocument[]> {
  if (reading) return reading;
  if (documents && Date.now() - readAt < maxAgeMs) return documents;
  const read = fetchDocuments().finally(() => {
    if (reading === read) reading = null;
  });
  reading = read;
  return read;
}

/** The last list read, however old, or null before the first. */
export const knownDocuments = (): readonly ReadableDocument[] | null => documents;

/** Reads the list for dictation, which works without it: words then come out as they were heard, and the next dictation asks again. */
export async function loadTitles(): Promise<void> {
  try {
    await readDocuments();
  } catch (error) {
    console.error(error);
  }
}

export const knownTitles = (): readonly string[] => titles;

export function forgetTitles(): void {
  asker += 1;
  documents = null;
  titles = NONE;
  reading = null;
}
