import { SourcesLoadError } from "@/components/admin/sources/sources-load-error";
import { SourcesPageClient } from "@/components/admin/sources/sources-page-client";
import { brainJson } from "@/lib/cf/brain-client";
import type { PeopleResponse } from "@/lib/contracts/people";
import type { SourcesResponse } from "@/lib/contracts/sources";
import { ScrollPane } from "@/ui/scroll-pane";

export const dynamic = "force-dynamic";

export default async function SourcesPage({
  searchParams,
}: {
  searchParams: Promise<{ upload?: string }>;
}) {
  const { upload } = await searchParams;
  let loaded: { sources: SourcesResponse; people: PeopleResponse } | null = null;
  try {
    const [sources, people] = await Promise.all([
      brainJson<SourcesResponse>("/admin/sources"),
      brainJson<PeopleResponse>("/admin/people"),
    ]);
    loaded = { sources, people };
  } catch {
    loaded = null;
  }
  return (
    <ScrollPane className="flex-1">
      {loaded ? (
        <SourcesPageClient
          initial={loaded.sources}
          initialUploadOpen={upload === "1"}
          peopleTotal={loaded.people.total}
        />
      ) : (
        <SourcesLoadError />
      )}
    </ScrollPane>
  );
}
