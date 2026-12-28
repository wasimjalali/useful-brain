/** Where a document opens from search: the reader beside the chat, at the matched section when there is one. */
export function documentHref(id: string, section: string | null): string {
  const params = new URLSearchParams({ doc: id });
  if (section) params.set("section", section);
  return `/chat?${params.toString()}`;
}
