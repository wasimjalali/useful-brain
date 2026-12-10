import { ActivityIcon } from "@/components/icons";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";

/** No activity this week, or none for the picked outcome, which offers the way back to all outcomes. */
export function ActivityEmpty({
  message,
  onShowAll,
}: {
  /** For example "No denied actions this week". */
  message: string;
  /** Omit when no filter is picked. */
  onShowAll?: () => void;
}) {
  return (
    <EmptyState
      description={onShowAll ? "Other outcomes may still have questions." : "Questions people ask show up here."}
      icon={<ActivityIcon />}
      title={message}
    >
      {onShowAll ? (
        <Button onClick={onShowAll} size={32} variant="secondary">
          Show all outcomes
        </Button>
      ) : null}
    </EmptyState>
  );
}
