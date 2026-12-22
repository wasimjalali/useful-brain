import { CheckIcon, FilePlusIcon, SearchIcon, SquarePenIcon } from "@/components/icons";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/ui/button";

import { formatSeconds, plural } from "./format";

export function NoEvidence({
  documentsSearched,
  latencyMs,
  requested,
  onEdit,
  onSearch,
  onRequest,
}: {
  documentsSearched: number;
  latencyMs?: number;
  requested: boolean;
  /** Puts the question back in the field to ask in other words. */
  onEdit: () => void;
  /** Looks for the question in Search. Omitted in View as: search reads with the admin's own rights. */
  onSearch?: () => void;
  /** Omitted for an answer Brain did not store: there is nothing to request against. */
  onRequest?: () => void;
}) {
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
          Edit question
        </Button>
        {onSearch ? (
          <Button icon={<SearchIcon className="size-4" />} onClick={onSearch} size={32}>
            Search documents
          </Button>
        ) : null}
        {requested ? (
          <span className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-fill px-3 text-[13px] font-medium text-muted-foreground">
            <CheckIcon className="size-4 text-success" />
            Requested
          </span>
        ) : onRequest ? (
          <Button icon={<FilePlusIcon className="size-4" />} onClick={onRequest} size={32} variant="secondary">
            Request this document
          </Button>
        ) : null}
      </div>
      {requested ? (
        <p className="m-0 text-xs leading-4 text-muted-foreground">Admins see it under Unanswered questions.</p>
      ) : null}
    </Alert>
  );
}
