import { InlineAlert } from "@/ui/inline-alert";

/** One Overview card that couldn't load. Retry reloads the page's data; the other cards stay as they are. */
export function CardError({ what, onRetry, retrying }: { what: string; onRetry: () => void; retrying: boolean }) {
  return (
    <InlineAlert action={{ label: retrying ? "Retrying" : "Retry", onClick: onRetry }}>
      {`Couldn't load ${what}.`}
    </InlineAlert>
  );
}
