import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Button } from "@/ui/button";

/** An empty filter on the base Empty, laid out flush left in the page's flow (PR 9 restyles empty states). */
export function ActivityEmpty({
  message,
  onShowAll,
}: {
  /** For example "No denied actions this week". */
  message: string;
  onShowAll: () => void;
}) {
  return (
    <Empty className="flex-none items-start justify-start gap-1.5 rounded-none p-0 py-10 text-left text-wrap">
      <EmptyHeader className="max-w-none items-start gap-0">
        <EmptyTitle className="text-base leading-5 font-medium text-foreground">{message}</EmptyTitle>
      </EmptyHeader>
      <EmptyContent className="max-w-none items-start gap-0 text-wrap">
        <Button onClick={onShowAll} size={32} variant="secondary">
          Show all outcomes
        </Button>
      </EmptyContent>
    </Empty>
  );
}
