import { RotateCcwIcon } from "@/components/icons";
import type { PastGenerationView } from "@/lib/contracts/admin-manage-view";
import { Button } from "@/ui/button";

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** Generations that were live before, newest first. The last ones are kept, each one a roll back away. */
export function PastGenerations({
  generations,
  busy,
  onRollback,
}: {
  generations: PastGenerationView[];
  busy: boolean;
  onRollback: (generation: PastGenerationView) => void;
}) {
  return (
    <section aria-label="Past generations">
      <ul className="m-0 flex list-none flex-col p-0 pt-1">
        {generations.map((generation) => (
          <li className="flex items-center gap-4 border-b border-border py-2.5 last:border-b-0" key={generation.id}>
            <div className="flex min-w-0 flex-1 flex-wrap gap-x-3 text-sm leading-5">
              <span className="font-medium">{generation.liveLabel}</span>
              <span className="text-foreground-3">
                {plural(generation.documents, "document")}
                {generation.emptied ? "" : ` · ${plural(generation.chunks, "chunk")}`}
                {generation.promotedBy ? ` · promoted by ${generation.promotedBy}` : ""}
              </span>
            </div>
            {generation.emptied ? (
              <span className="text-sm leading-5 text-foreground-3">Can&apos;t be rolled back to any more</span>
            ) : (
              <Button
                disabled={busy}
                icon={<RotateCcwIcon className="size-3.5" />}
                onClick={() => onRollback(generation)}
                size={32}
                variant="secondary"
              >
                Roll back
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
