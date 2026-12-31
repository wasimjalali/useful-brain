import { PageProblem } from "@/components/auth/page-problem";
import { LibraryClient } from "@/components/library/library-client";
import { PageHeader } from "@/ui/page-header";
import { brainJson } from "@/lib/cf/brain-client";
import type { OwnRequestsResponse } from "@/lib/contracts/document-requests";
import type { LibraryResponse } from "@/lib/contracts/library";
import { toPublicAppError, type PublicAppError } from "@/lib/rag/app-errors";

export const dynamic = "force-dynamic";

export default async function LibraryPage() {
  let documents: LibraryResponse["documents"] | null = null;
  let failure: PublicAppError | null = null;
  // Your requests fails on its own, in its own tab: the documents don't need it.
  const requestsRead = brainJson<OwnRequestsResponse>("/document-requests").then(
    ({ requests }) => requests,
    (cause: unknown) => {
      console.error("own_requests_failed", cause instanceof Error ? cause.name : "unknown");
      return null;
    },
  );
  try {
    documents = (await brainJson<LibraryResponse>("/library")).documents;
  } catch (cause) {
    failure = toPublicAppError(cause);
  }
  const requests = await requestsRead;
  return (
    <div className="ub-library flex min-h-0 flex-1 flex-col overflow-y-auto">
      <PageHeader
        subtitle={documents?.length ? `${documents.length} ${documents.length === 1 ? "document" : "documents"} you can read` : undefined}
        title="Library"
      />
      {documents ? (
        <LibraryClient documents={documents} requests={requests} />
      ) : (
        <div className="px-12 pt-6 max-md:px-5">
          <PageProblem message="Couldn't load the Library." signedOut={failure?.code === "AUTH_REQUIRED"} />
        </div>
      )}
    </div>
  );
}
