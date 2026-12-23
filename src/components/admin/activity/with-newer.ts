/**
 * A newer first page over the rows on screen: what Load more added stays under it, with its cursor. If more than a
 * page of rows came in since, the two don't meet, and the newer page starts the list over rather than hide a gap.
 */
export function withNewer<Page extends { rows: { id: string }[]; nextCursor: string | null }>(page: Page | null, newer: Page): Page {
  const last = newer.rows.at(-1)?.id;
  const meets = page && newer.nextCursor ? page.rows.findIndex((row) => row.id === last) : -1;
  if (!page || meets < 0) return newer;
  return { ...newer, rows: [...newer.rows, ...page.rows.slice(meets + 1)], nextCursor: page.nextCursor };
}
