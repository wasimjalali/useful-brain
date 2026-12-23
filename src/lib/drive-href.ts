const DRIVE_HOSTS = new Set(["docs.google.com", "drive.google.com"]);

/** A stored link as an href, only when it's https on Google Drive or Docs. Anything else is null, so it's never a link. */
export function driveHref(url: string | null | undefined): string | null {
  if (!url || !URL.canParse(url)) return null;
  const parsed = new URL(url);
  const plain = parsed.port === "" && parsed.username === "" && parsed.password === "";
  return parsed.protocol === "https:" && plain && DRIVE_HOSTS.has(parsed.hostname) ? parsed.href : null;
}
