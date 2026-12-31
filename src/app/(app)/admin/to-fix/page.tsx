import { loadShellData } from "@/app/shell-data";
import { NothingLive } from "@/components/admin/nothing-live";
import { PageProblem } from "@/components/auth/page-problem";
import { CheckDocumentsButton } from "@/components/admin/to-fix/check-documents-button";
import { ToFixPageClient } from "@/components/admin/to-fix/to-fix-page-client";
import { brainJson } from "@/lib/cf/brain-client";
import type { ToFixResponse } from "@/lib/contracts/to-fix";
import { toPublicAppError } from "@/lib/rag/app-errors";
import { PageHeader } from "@/ui/page-header";
import { ScrollPane } from "@/ui/scroll-pane";

import { mapCheck, mapToFix } from "./mappers";

export const dynamic = "force-dynamic";

export default async function ToFixPage() {
  // An empty library has nothing to compare or fix.
  const [{ response, signedOut }, { retrievalReady }] = await Promise.all([
    brainJson<ToFixResponse>("/admin/to-fix").then(
      (response) => ({ response, signedOut: false }),
      (error: unknown) => {
        console.error("to_fix_failed", error instanceof Error ? error.name : "unknown");
        return { response: null, signedOut: toPublicAppError(error).code === "AUTH_REQUIRED" };
      },
    ),
    loadShellData(),
  ]);
  return (
    <ScrollPane className="flex-1">
      <PageHeader
        actions={response?.canAct && retrievalReady ? <CheckDocumentsButton check={mapCheck(response.check, response.generatedAt)} /> : undefined}
        subtitle={response && response.items.length > 0 ? "The ones that affect most people first" : undefined}
        title="To fix"
      />
      <div className="px-12 pt-4 pb-10">
        {response?.items.length === 0 && !retrievalReady ? (
          <NothingLive />
        ) : response ? (
          <ToFixPageClient view={mapToFix(response)} />
        ) : (
          <PageProblem message="Couldn't load what there is to fix." signedOut={signedOut} />
        )}
      </div>
    </ScrollPane>
  );
}
