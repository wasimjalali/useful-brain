import type { AppErrorCode } from "@/lib/rag/app-errors";
import { InlineAlert } from "@/ui/inline-alert";

const FAILED = "The answer stopped before it finished. Your question is saved.";
const STOPPED = "You stopped this answer. Your question is saved.";
/** Says nothing of whether it was removed or restricted. */
const DOCUMENT_LOST = "You can't ask about that document any more.";
const SIGNED_OUT = "Your session has ended. Sign in to continue.";
/** Failures a Retry can fix that have their own words. */
const RETRYABLE: Partial<Record<AppErrorCode, string>> = {
  PROVIDER_TEMPORARY: "The knowledge base is unavailable right now. Your question is saved.",
  RATE_LIMITED: "This chat was still answering another question. Your question is saved.",
};

/** Why a turn has no answer, and the way on. */
export function ErrorAlert({
  onRetry,
  onSignIn,
  onAskEveryDocument,
  message,
  code,
  retryable = true,
  retryDisabled = false,
  stopped = false,
}: {
  onRetry: () => void;
  onSignIn?: () => void;
  /** Asks the question again without its document. Set for a question about one. */
  onAskEveryDocument?: () => void;
  /** Reason to show for a failure that retrying will not fix. */
  message?: string | null;
  code?: AppErrorCode;
  retryable?: boolean;
  retryDisabled?: boolean;
  /** The person pressed Stop: nothing failed. */
  stopped?: boolean;
}) {
  const retry = { label: "Retry", onClick: onRetry, disabled: retryDisabled };
  if (stopped) {
    return (
      <InlineAlert action={retry} quiet>
        {STOPPED}
      </InlineAlert>
    );
  }
  if (code === "AUTH_REQUIRED") {
    return <InlineAlert action={onSignIn ? { label: "Sign in", onClick: onSignIn } : undefined}>{SIGNED_OUT}</InlineAlert>;
  }
  if (code === "NOT_FOUND" && onAskEveryDocument) {
    return (
      <InlineAlert action={{ label: "Ask every document", onClick: onAskEveryDocument, disabled: retryDisabled }}>
        {DOCUMENT_LOST}
      </InlineAlert>
    );
  }
  return (
    <InlineAlert action={retryable ? retry : undefined}>
      {retryable ? ((code && RETRYABLE[code]) ?? FAILED) : (message ?? FAILED)}
    </InlineAlert>
  );
}
