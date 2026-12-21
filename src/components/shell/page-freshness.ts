/**
 * When a page painted from the browser's cache must be read again behind it. Next keeps a visited page for a minute
 * (next.config.ts) and a prefetched one for longer, and can't tell that a question asked in this tab changed Activity.
 */

/** A prefetched page older than this is read again once it's on screen. */
export const PREFETCH_FRESH_MS = 30_000;

let changed = false;
/** Path to when it was first prefetched. Next keeps that first copy, so a later prefetch doesn't make it newer. */
const prefetched = new Map<string, number>();

/** Something this tab did (a question, a vote, an approval, a setting) can show on another page. */
export function markPagesChanged(): void {
  changed = true;
}

export function markPrefetched(path: string, now = Date.now()): void {
  if (!prefetched.has(path)) prefetched.set(path, now);
}

/** Whether the page just landed on must be read again. Asking clears the marks: the refresh drops every kept page. */
export function takeRefresh(path: string, now = Date.now()): boolean {
  const at = prefetched.get(path);
  if (!changed && (at === undefined || now - at <= PREFETCH_FRESH_MS)) return false;
  changed = false;
  prefetched.clear();
  return true;
}
