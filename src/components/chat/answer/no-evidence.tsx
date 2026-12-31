import { CheckIcon, CircleXIcon, FilePlusIcon, FileTextIcon, SearchIcon, SquarePenIcon } from "@/components/icons";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/ui/button";
import type { ChatTurnExtras, ClosestDocument } from "@/lib/contracts/chat";
import { REQUEST_STATUS_LABEL } from "@/lib/labels";

import { formatSeconds, plural } from "./format";

type Outcome = NonNullable<ChatTurnExtras["requestOutcome"]>;

/** Fixed copy: it never names a document, because whoever asked may not be allowed to read it. */
function requestNote(requested: boolean, request: Outcome | undefined): string | null {
  if (requested) return "An admin will see it. What happens to it shows in Library, under Your requests.";
  if (!request) return null;
  if (request.outcome === "answered") {
    return request.refusedAgain
      ? "An admin marked this answered, but I still can't find an answer in what you can read."
      : "An admin marked this answered. Ask again to see what you can read now.";
  }
  return request.refusedAgain ? "An admin declined your last request." : "An admin declined your request.";
}

const PILL = "inline-flex h-8 items-center gap-1.5 rounded-lg bg-fill px-3 text-[13px] font-medium text-muted-foreground";

/** The documents the search came closest to. The line above them never says one has the answer: none was found in them. */
function ClosestDocuments({
  documents,
  only,
  onOpen,
}: {
  documents: ClosestDocument[];
  /** The one document was all that was searched: what came closest is a part of it. */
  only: boolean;
  onOpen: (document: ClosestDocument) => void;
}) {
  return (
    <div className="flex max-w-lg flex-col gap-2">
      <p className="m-0 text-[13px] leading-5 text-foreground-3">
        {only
          ? "This part came closest. It may not have your answer."
          : documents.length === 1
            ? "This document came closest. It may not have your answer."
            : "These documents came closest. They may not have your answer."}
      </p>
      <ul aria-label="Closest documents" className="m-0 flex list-none flex-col rounded-xl p-1 shadow-edge">
        {documents.map((document) => (
          <li key={document.documentId}>
            <button
              className="ub-ring flex w-full min-w-0 cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-fill active:bg-fill-hover"
              onClick={() => onOpen(document)}
              type="button"
            >
              <FileTextIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-sm leading-5 font-medium text-foreground">{document.title}</span>
                {document.section && document.section !== document.title ? (
                  <span className="truncate text-xs leading-4 text-muted-foreground">{document.section}</span>
                ) : null}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function NoEvidence({
  alsoInFile = false,
  checking = false,
  closest = [],
  documentTitle,
  documentsSearched,
  latencyMs,
  requested,
  outcome: request,
  onEdit,
  onSearch,
  onOpenClosest,
  onRequest,
}: {
  /** The person's own file was read too, and says nothing about it either. */
  alsoInFile?: boolean;
  /** The question's document is being checked before the question goes back in the field. */
  checking?: boolean;
  /** Readable documents the search came close to; without any, the card is only its next steps. */
  closest?: ClosestDocument[];
  /** The one document searched, while the person can read it. */
  documentTitle?: string;
  /** Null when the question was about one document, the only one searched. */
  documentsSearched: number | null;
  latencyMs?: number;
  /** An open request covers this question. */
  requested: boolean;
  /** How the last request for this question ended. */
  outcome?: Outcome;
  /** Puts the question back in the field to ask in other words. */
  onEdit: () => void;
  /** Looks for the question in Search. Omitted in View as: search reads with the admin's own rights. */
  onSearch?: () => void;
  onOpenClosest: (document: ClosestDocument) => void;
  /** Omitted for an answer Brain did not store: there is nothing to request against. */
  onRequest?: () => void;
}) {
  const one = documentsSearched === null;
  const note = requestNote(requested, request);
  // The outcome speaks for this refusal only when it came after it. A later refusal can be requested again.
  const outcome = requested || request?.refusedAgain ? undefined : request?.outcome;
  // The closest documents lead, so the steps under them are quiet.
  const steps = closest.length > 0 ? "ghost" : "secondary";
  // An Alert for the structure, styled as the answer's own text: it isn't announced as an alert.
  return (
    <Alert className="flex flex-col gap-3 rounded-none border-0 bg-transparent p-0" role={undefined}>
      <div className="flex flex-col gap-1">
        {/* Copy reads this line and the next (answer-copy.ts). */}
        <p className="m-0 text-[15px] leading-6 text-foreground" data-look="answer">
          I couldn&apos;t find this in {alsoInFile ? "your file or " : ""}{one ? "the document you asked about" : "the documents you can read"}, so I won&apos;t guess.
        </p>
        <span className="font-mono text-[11px] wrap-anywhere text-muted-foreground" data-searched="">
          Searched {one ? (documentTitle ?? "this document") : plural(documentsSearched, "document", "documents")}
          {latencyMs === undefined ? null : ` · ${formatSeconds(latencyMs)}`}
        </span>
      </div>
      {closest.length > 0 ? <ClosestDocuments documents={closest} onOpen={onOpenClosest} only={one} /> : null}
      <div className={closest.length > 0 ? "-ml-3 flex flex-wrap items-center" : "flex flex-wrap items-center gap-2"}>
        <Button icon={<SquarePenIcon className="size-4" />} onClick={onEdit} size={32} touch variant={steps}>
          {checking ? "Checking the document" : outcome === "answered" ? "Ask again" : "Edit question"}
        </Button>
        {onSearch ? (
          <Button icon={<SearchIcon className="size-4" />} onClick={onSearch} size={32} touch variant={steps}>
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
          <Button icon={<FilePlusIcon className="size-4" />} onClick={onRequest} size={32} touch variant={steps}>
            {/* Under a list, or after a question about one, "this document" would read as that one. */}
            {request ? "Request again" : one || closest.length > 0 ? "Request a missing document" : "Request this document"}
          </Button>
        ) : null}
      </div>
      {note ? <p className="m-0 text-xs leading-4 text-muted-foreground">{note}</p> : null}
    </Alert>
  );
}
