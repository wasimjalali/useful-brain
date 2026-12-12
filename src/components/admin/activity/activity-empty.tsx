import { ActivityIcon } from "@/components/icons";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";

/** No activity in the last 7 days, or none for the picked filters, which offers the way back to everything. */
export function ActivityEmpty({
  message,
  onShowAll,
}: {
  /** For example "No denied actions in the last 7 days". */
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
