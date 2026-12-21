/** The Evals page with one run open. */
export function runHref(id: string): string {
  return `/admin/evals?run=${encodeURIComponent(id)}`;
}
