import { CHAT_FILE_GONE_MESSAGE } from "@/lib/contracts/chat-files";
import { limitReason, type QuestionLimit } from "@/lib/contracts/question-limits";
import type { AppErrorCode } from "@/lib/rag/app-errors";
import { InlineAlert } from "@/ui/inline-alert";

const FAILED = "The answer stopped before it finished. Your question is saved.";
const STOPPED = "You stopped this answer. Your question is saved.";
/** Says nothing of whether it was removed or restricted. */
const DOCUMENT_LOST = "You can't ask about that document any more.";
const FILE_GONE = "The file for this question can't be used any more.";
const FILE_ON_ITS_WAY = "Your question goes out again once the file is read.";
const SIGNED_OUT = "Your session has ended. Sign in to continue.";
/** Failures a Retry can fix that have their own words. */
const RETRYABLE: Partial<Record<AppErrorCode, string>> = {
  PROVIDER_TEMPORARY: "The knowledge base is unavailable right now. Your question is saved.",
  RATE_LIMITED: "This chat was still answering another question. Your question is saved.",
};

/** "tomorrow at 02:00", in the reader's own zone. The next UTC day starts within 24 hours, so it's today or tomorrow. */
function opening(opensAt: number, now: number): string {
  const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(opensAt);
  return `${new Date(opensAt).toDateString() === new Date(now).toDateString() ? "today" : "tomorrow"} at ${time}`;
}

/** Why a turn has no answer, and the way on. */
export function ErrorAlert({
  onRetry,
  onSignIn,
  onAskEveryDocument,
  onAddFile,
  onAskWithFile,
  onAskWithoutFile,
  waitsForFile = false,
  message,
  code,
  limit,
  retryable = true,
  retryDisabled = false,
  stopped = false,
}: {
  onRetry: () => void;
  onSignIn?: () => void;
  /** Asks the question again without its document. Set for a question about one. */
  onAskEveryDocument?: () => void;
  /** Picks the question's file again and asks once more. Left out while files in chats are off. */
  onAddFile?: () => void;
  /** Asks once more with the file the chat has now. */
  onAskWithFile?: () => void;
  onAskWithoutFile?: () => void;
  /** The file picked for it is being read. */
  waitsForFile?: boolean;
  /** Reason to show for a failure that retrying will not fix. */
  message?: string | null;
  code?: AppErrorCode;
  /** The daily limit that refused the question, and the page's clock: Retry comes back when questions open again. */
  limit?: QuestionLimit & { now: number };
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
  if (limit) {
    // Brain stored nothing, so only this page has the question.
    return limit.now >= limit.opensAt ? (
      <InlineAlert action={retry} quiet>
        You can ask this again now.
      </InlineAlert>
    ) : (
      <InlineAlert quiet>
        {limitReason(limit.scope)} You can ask again {opening(limit.opensAt, limit.now)}. Your question stays here while this page is open.
      </InlineAlert>
    );
  }
  if (code === "NOT_FOUND" && onAskEveryDocument) {
    return (
      <InlineAlert action={{ label: "Ask every document", onClick: onAskEveryDocument, disabled: retryDisabled }}>
        {DOCUMENT_LOST}
      </InlineAlert>
    );
  }
  if (code === "FILE_GONE" && waitsForFile) return <InlineAlert quiet>{FILE_ON_ITS_WAY}</InlineAlert>;
  if (code === "FILE_GONE" && onAskWithoutFile) {
    const without = { label: "Ask without it", onClick: onAskWithoutFile, disabled: retryDisabled };
    if (onAskWithFile) {
      return (
        <InlineAlert action={{ label: "Ask with this chat's file", onClick: onAskWithFile, disabled: retryDisabled }} other={without}>
          {FILE_GONE}
        </InlineAlert>
      );
    }
    // While files in chats are off there's none to add.
    return onAddFile ? (
      <InlineAlert action={{ label: "Add it again", onClick: onAddFile, disabled: retryDisabled }} other={without}>
        {CHAT_FILE_GONE_MESSAGE}
      </InlineAlert>
    ) : (
      <InlineAlert action={without}>{FILE_GONE}</InlineAlert>
    );
  }
  return (
    <InlineAlert action={retryable ? retry : undefined}>
      {retryable ? ((code && RETRYABLE[code]) ?? FAILED) : (message ?? FAILED)}
    </InlineAlert>
  );
}
