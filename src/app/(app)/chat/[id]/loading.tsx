import { Skeleton } from "@/ui/skeleton";

/**
 * A saved chat while it loads: a question, an answer's lines and the composer
 * dock, where they will land. Next prefetches it with the rail's links, so a
 * switch shows this at once.
 */
export default function Loading() {
  return (
    <div aria-busy="true" className="flex min-h-0 flex-1 flex-col" role="status">
      <span className="sr-only">Loading chat</span>
      <div className="h-13 shrink-0 max-md:hidden" />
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
