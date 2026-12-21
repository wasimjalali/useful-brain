import { Skeleton } from "@/ui/skeleton";

/**
 * A page while it loads: a saved chat's question, answer lines and composer dock, or a quiet column for anything else.
 * It shows on a full page load, and on a switch only when the page is slow to arrive (AppShell). It must never be the
 * fallback of a switch: React then holds the finished page back until 300 ms after the fallback painted.
 */
export function PageSkeleton({ path }: { path: string }) {
  if (path.startsWith("/chat/")) {
    return (
      <div aria-busy="true" className="flex min-h-0 flex-1 flex-col" role="status">
        <span className="sr-only">Loading chat</span>
        <div className="h-13 shrink-0" />
        <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 overflow-hidden px-6 pt-4">
          <div className="flex justify-end">
            <Skeleton height={40} radius={18} width="46%" />
          </div>
          <div className="flex flex-col gap-2.5">
            <Skeleton width="92%" />
            <Skeleton width="86%" />
            <Skeleton width="64%" />
            <span className="mt-1 flex gap-2">
              <Skeleton height={32} radius={10} width={180} />
              <Skeleton height={32} radius={10} width={150} />
            </span>
          </div>
        </div>
        <div className="mx-auto w-full max-w-3xl shrink-0 px-6 pb-6">
          <Skeleton height={52} radius={26} />
        </div>
      </div>
    );
  }
  return (
    <div aria-busy="true" className="mx-auto w-full max-w-3xl flex-1 px-6 py-10" role="status">
      <span className="sr-only">Loading</span>
      <div className="flex flex-col gap-3">
        <Skeleton height={24} width={220} />
        <Skeleton width="92%" />
        <Skeleton width="80%" />
        <Skeleton width="56%" />
      </div>
    </div>
  );
}
