import { Skeleton } from "@/ui/skeleton";

/** Any page's first paint while it loads: a quiet column in the page's place, never a blank screen. */
export default function Loading() {
  return (
    <div aria-busy="true" className="flex min-h-dvh items-center justify-center bg-background p-6" role="status">
      <span className="sr-only">Loading</span>
      <div className="flex w-full max-w-sm flex-col gap-3">
        <Skeleton height={20} width={160} />
        <Skeleton width="92%" />
        <Skeleton width="76%" />
      </div>
    </div>
  );
}
