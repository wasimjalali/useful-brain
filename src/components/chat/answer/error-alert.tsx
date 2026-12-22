import { InlineAlert } from "@/ui/inline-alert";

const STOPPED = "The answer stopped before it finished. Your question is saved.";
const UNAVAILABLE = "The knowledge base is unavailable right now. Your question is saved.";
const SIGNED_OUT = "Your session has ended. Sign in to continue.";

export function ErrorAlert({
  onRetry,
  onSignIn,
  message,
  retryable = true,
  retryDisabled = false,
  signedOut = false,
  unavailable = false,
}: {
  onRetry: () => void;
  onSignIn?: () => void;
  /** Reason to show for a failure that retrying will not fix. */
  message?: string | null;
  retryable?: boolean;
  retryDisabled?: boolean;
  signedOut?: boolean;
  /** Retrieval or the model was down: say so instead of "stopped". */
  unavailable?: boolean;
}) {
  const action = signedOut
    ? onSignIn
      ? { label: "Sign in", onClick: onSignIn }
      : undefined
    : retryable
      ? { label: "Retry", onClick: onRetry, disabled: retryDisabled }
      : undefined;
  return (
    <div className="flex flex-col gap-3">
      <InlineAlert action={action}>
        {signedOut ? SIGNED_OUT : retryable ? (unavailable ? UNAVAILABLE : STOPPED) : (message ?? STOPPED)}
      </InlineAlert>
    </div>
  );
}
