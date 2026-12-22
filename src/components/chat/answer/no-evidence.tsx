import { CheckIcon, CircleXIcon, FilePlusIcon, SearchIcon, SquarePenIcon } from "@/components/icons";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/ui/button";
import type { ChatTurnExtras } from "@/lib/contracts/chat";
import { REQUEST_STATUS_LABEL } from "@/lib/labels";

import { formatSeconds, plural } from "./format";

type Outcome = NonNullable<ChatTurnExtras["requestOutcome"]>;

/** Fixed copy: it never names a document, because whoever asked may not be allowed to read it. */
function requestNote(requested: boolean, request: Outcome | undefined): string | null {
  if (requested) return "An admin will see it. What happens to it shows in Library, under Your requests.";
  if (!request) return null;
  if (request.outcome === "answered") {
    return request.refusedAgain
      ? "An admin marked your last request answered, but I still can't find an answer in what you can read."
      : "An admin marked your request answered. Ask again to see what you can read now.";
  }
  return request.refusedAgain ? "An admin declined your last request." : "An admin declined your request.";
}

const PILL = "inline-flex h-8 items-center gap-1.5 rounded-lg bg-fill px-3 text-[13px] font-medium text-muted-foreground";

export function NoEvidence({
  documentsSearched,
  latencyMs,
  requested,
  outcome: request,
  onEdit,
  onSearch,
  onRequest,
}: {
  documentsSearched: number;
  latencyMs?: number;
  /** An open request covers this question. */
  requested: boolean;
  /** How the last request for this question ended. */
  outcome?: Outcome;
  /** Puts the question back in the field to ask in other words. */
  onEdit: () => void;
  /** Looks for the question in Search. Omitted in View as: search reads with the admin's own rights. */
  onSearch?: () => void;
  /** Omitted for an answer Brain did not store: there is nothing to request against. */
  onRequest?: () => void;
}) {
  const note = requestNote(requested, request);
  // The outcome speaks for this refusal only when it came after it. A later refusal can be requested again.
  const outcome = requested || request?.refusedAgain ? undefined : request?.outcome;
  // An Alert for the structure, styled as the answer's own text: it isn't announced as an alert.
  return (
    <Alert className="flex flex-col gap-3 rounded-none border-0 bg-transparent p-0" role={undefined}>
      <div className="flex flex-col gap-1">
        <p className="m-0 text-[15px] leading-6 text-foreground">
          I couldn&apos;t find this in the documents you can read, so I won&apos;t guess.
        </p>
        <span className="font-mono text-[11px] text-muted-foreground">
          Searched {plural(documentsSearched, "document", "documents")}
          {latencyMs === undefined ? null : ` · ${formatSeconds(latencyMs)}`}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button icon={<SquarePenIcon className="size-4" />} onClick={onEdit} size={32}>
          {outcome === "answered" ? "Ask again" : "Edit question"}
        </Button>
        {onSearch ? (
          <Button icon={<SearchIcon className="size-4" />} onClick={onSearch} size={32}>
            Search documents
          </Button>
        ) : null}
        {requested ? (
          <span className={PILL}>
            <CheckIcon className="size-4 text-success" />
            Requested
          </span>
        ) : outcome ? (
          <span className={PILL}>
            {outcome === "answered" ? <CheckIcon className="size-4 text-success" /> : <CircleXIcon className="size-4" />}
            {REQUEST_STATUS_LABEL[outcome]}
          </span>
        ) : onRequest ? (
          <Button icon={<FilePlusIcon className="size-4" />} onClick={onRequest} size={32} variant="secondary">
            {request ? "Request again" : "Request this document"}
          </Button>
        ) : null}
      </div>
      {note ? <p className="m-0 text-xs leading-4 text-muted-foreground">{note}</p> : null}
    </Alert>
  );
}
