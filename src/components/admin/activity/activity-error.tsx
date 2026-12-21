import { InlineAlert } from "@/ui/inline-alert";

export function ActivityError({ onRetry, retrying = false }: { onRetry: () => void; retrying?: boolean }) {
  return (
    <InlineAlert action={{ label: retrying ? "Retrying" : "Retry", onClick: onRetry }}>
      {"Couldn't load activity. The operations database didn't respond."}
    </InlineAlert>
  );
}
