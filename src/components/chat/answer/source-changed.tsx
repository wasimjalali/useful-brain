function named(documents: string[]): string {
  const [first, ...others] = documents;
  if (others.length === 0) return `${first} has`;
  return `${first} and ${others.length} ${others.length === 1 ? "other source" : "other sources"} have`;
}

/** One line under a stored answer's sources: what it took from these documents isn't in their live version any more. */
export function SourceChanged({
  documents,
  onAskAgain,
  disabled,
}: {
  /** Titles, as the sources row names them. At least one. */
  documents: string[];
  onAskAgain: () => void;
  /** Another question is running. */
  disabled: boolean;
}) {
  return (
    <p className="m-0 text-xs leading-4 wrap-break-word text-foreground-3">
      {named(documents)} changed since this answer.{" "}
      <button
        className="ub-ring rounded-xs font-medium text-foreground underline decoration-border-strong underline-offset-4 transition-colors duration-(--app-dur-tone) enabled:hover:decoration-foreground enabled:active:text-foreground-3 disabled:cursor-not-allowed disabled:text-muted-foreground disabled:no-underline"
        disabled={disabled}
        onClick={onAskAgain}
        type="button"
      >
        Ask again
      </button>
    </p>
  );
}
