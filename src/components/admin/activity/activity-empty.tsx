import { Button } from "@/ui/button";

export function ActivityEmpty({
  message,
  onShowAll,
}: {
  /** For example "No denied actions this week". */
  message: string;
  onShowAll: () => void;
}) {
  return (
    <div className="flex flex-col items-start gap-1.5 py-10">
      <span className="text-base leading-5 font-medium text-foreground">{message}</span>
      <Button onClick={onShowAll} size={32} variant="secondary">
        Show all outcomes
      </Button>
    </div>
  );
}
