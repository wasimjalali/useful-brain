import { SourcesLoadError } from "@/components/admin/sources/sources-load-error";
import { SourcesPageClient } from "@/components/admin/sources/sources-page-client";
import { brainJson } from "@/lib/cf/brain-client";
import type { PeopleCountResponse } from "@/lib/contracts/people";
import type { SourcesResponse } from "@/lib/contracts/sources";
import { toPublicAppError } from "@/lib/rag/app-errors";
import { ScrollPane } from "@/ui/scroll-pane";

export const dynamic = "force-dynamic";

export default async function SourcesPage({
  searchParams,
}: {
  searchParams: Promise<{ upload?: string; question?: string }>;
}) {
  const { upload, question } = await searchParams;
  // Overview's Add document carries the unanswered question, shown in the upload dialog as context.
  const uploadQuestion = upload === "1" && typeof question === "string" ? question.trim().slice(0, 300) : "";
  // Sources load on their own: if the people count fails, the page still renders and the
  // readers dialogs just don't claim a number.
  const [sources, people] = await Promise.allSettled([
    brainJson<SourcesResponse>("/admin/sources"),
    brainJson<PeopleCountResponse>("/admin/people/count"),
  ]);
  if (people.status === "rejected") {
    console.error("sources_people_count_failed", people.reason instanceof Error ? people.reason.name : "unknown");
  }
  return (
    <ScrollPane className="flex-1">
      {sources.status === "fulfilled" ? (
        <SourcesPageClient
          initial={sources.value}
          initialUploadOpen={upload === "1"}
          uploadQuestion={uploadQuestion || undefined}
          peopleTotal={people.status === "fulfilled" ? people.value.enabledTotal : null}
        />
      ) : (
        <SourcesLoadError signedOut={toPublicAppError(sources.reason).code === "AUTH_REQUIRED"} />
      )}
    </ScrollPane>
  );
}
