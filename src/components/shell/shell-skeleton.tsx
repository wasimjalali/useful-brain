import { Skeleton } from "@/ui/skeleton";

const CHAT_ROWS = ["72%", "58%", "84%", "64%", "48%"];

/**
 * The shell's shape while its data loads: the rail with its rows and an empty
 * stage. It paints with the first bytes, so the page never starts blank; the
 * real shell replaces it in place.
 */
export function ShellSkeleton() {
  return (
    <div aria-busy="true" className="ub-shell">
      <span className="sr-only">Loading</span>
      <div className="flex w-62 shrink-0 flex-col gap-1 p-2.5 max-md:hidden">
        <span className="flex h-10 items-center gap-2.5 px-2.5">
          <Skeleton height={20} radius={6} width={20} />
          <Skeleton height={12} width={96} />
        </span>
        {[0, 1, 2].map((row) => (
          <span className="flex h-8 items-center gap-2.5 px-2.5" key={row}>
            <Skeleton height={16} radius={4} width={16} />
            <Skeleton height={10} width={row === 0 ? 72 : 56} />
          </span>
        ))}
        <span className="mt-4 flex flex-col gap-1 px-2.5">
          <Skeleton height={8} width={40} />
          {CHAT_ROWS.map((width) => (
            <span className="flex h-8 items-center" key={width}>
              <Skeleton height={10} width={width} />
            </span>
          ))}
        </span>
      </div>
      <div className="ub-bar" />
      <div className="ub-stage" />
    </div>
  );
}
