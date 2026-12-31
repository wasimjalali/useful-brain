import { PageProblem } from "@/components/auth/page-problem";
import { PageHeader } from "@/ui/page-header";

export function SourcesLoadError({ signedOut }: { signedOut: boolean }) {
  return (
    <>
      <PageHeader title="Sources" />
      <div className="px-12 pt-6">
        <PageProblem message="Couldn't load sources. The corpus database didn't respond." signedOut={signedOut} />
      </div>
    </>
  );
}
