import { PageHeader } from "@/ui/page-header";
import { RetryAlert } from "@/ui/retry-alert";

export function SourcesLoadError() {
  return (
    <>
      <PageHeader title="Sources" />
      <div className="px-12 pt-6">
        <RetryAlert>{"Couldn't load sources. The corpus database didn't respond."}</RetryAlert>
      </div>
    </>
  );
}
