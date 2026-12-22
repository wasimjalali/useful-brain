import { LibraryClient } from "@/components/library/library-client";
import { PageHeader } from "@/ui/page-header";
import { brainJson } from "@/lib/cf/brain-client";
import type { OwnRequestsResponse } from "@/lib/contracts/document-requests";
import type { LibraryResponse } from "@/lib/contracts/library";
import { toPublicAppError } from "@/lib/rag/app-errors";

export const dynamic = "force-dynamic";

export default async function LibraryPage() {
  let documents: LibraryResponse["documents"] | null = null;
  let error: string | null = null;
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
    error = toPublicAppError(cause).message;
  }
  const requests = await requestsRead;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <PageHeader
        subtitle={documents ? `${documents.length} documents you can read` : undefined}
        title="Library"
      />
      {documents ? (
        <LibraryClient documents={documents} requests={requests} />
      ) : (
        <p className="px-12 py-8 text-[13px] text-foreground-3" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
