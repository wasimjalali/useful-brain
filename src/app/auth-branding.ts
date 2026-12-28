import { unstable_rethrow } from "next/navigation";
import { cache } from "react";

import { loadWorkspaceBranding } from "@/app/shell-data";
import { AppError } from "@/lib/rag/app-errors";
import { DEFAULT_WORKSPACE_BRANDING, type WorkspaceBranding } from "@/lib/workspace-branding";

/**
 * The company and product name for the sign-in and invite pages, which must still load when Brain
 * can't be reached. Cached per request: the page and its tab title share one read and one log line.
 * Next's own redirect and dynamic-rendering errors are rethrown, never treated as a failed read.
 */
export const loadSignInBranding = cache(async (): Promise<WorkspaceBranding> => {
  try {
    return await loadWorkspaceBranding();
  } catch (error) {
    unstable_rethrow(error);
    console.error(
      "workspace_branding_load_failed",
      error instanceof AppError ? error.code : error instanceof Error ? error.name : "unknown",
    );
    return DEFAULT_WORKSPACE_BRANDING;
  }
});
