// The titles of the documents this person can read, for dictation's title correction (titles.ts). They come from the
// Library's own access-checked list, stay in this tab's memory and go when who's asking changes (app-shell.tsx). While
// they aren't here, dictation works without them. In every page's first load, so what uses them isn't imported here.

const FRESH_MS = 10 * 60_000;
const NONE: readonly string[] = [];

let list = NONE;
let askedAt: number | null = null;
/** Goes up when the list is dropped, so an answer for the last person never lands. */
let asker = 0;

/** Fetches the list, unless a fresh one is here or on its way. */
export async function loadTitles(): Promise<void> {
  if (askedAt !== null && Date.now() - askedAt < FRESH_MS) return;
  askedAt = Date.now();
  const askedBy = asker;
  try {
    const response = await fetch("/api/library/titles");
    if (!response.ok) throw new Error(`The titles for dictation answered ${response.status}.`);
    const { titles } = (await response.json()) as { titles: string[] };
    if (askedBy !== asker) return;
    list = titles;
  } catch (error) {
    // Nothing for the person to do: words come out as they were heard. The next dictation asks again.
    console.error(error);
    if (askedBy === asker) askedAt = null;
  }
}

export const knownTitles = (): readonly string[] => list;

export function forgetTitles(): void {
  asker += 1;
  list = NONE;
  askedAt = null;
}
