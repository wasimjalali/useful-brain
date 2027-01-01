/**
 * Old URLs that still resolve. Each page under these paths redirects to the
 * target, so old bookmarks keep working.
 */
export const LEGACY_REDIRECTS = {
  "/knowledge": "/admin/sources",
  "/knowledge/new": "/admin/sources?upload=1",
  "/evaluations": "/admin/evals",
  "/settings": "/chat?settings=1",
} as const;
