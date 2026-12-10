import { CheckIcon, FilePlusIcon } from "@/components/icons";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/ui/button";

import { formatSeconds, plural } from "./format";

export function NoEvidence({
  documentsSearched,
  latencyMs,
  requested,
  onRequest,
}: {
  documentsSearched: number;
  latencyMs?: number;
  requested: boolean;
  /** Omitted for an answer Brain did not store: there is nothing to request against. */
  onRequest?: () => void;
}) {
  // An Alert for the structure, styled as the answer's own text: it isn't announced as an alert.
  return (
    <Alert className="flex flex-col gap-3 rounded-none border-0 bg-transparent p-0" role={undefined}>
      <p className="m-0 text-[15px] leading-6 text-foreground">
        I couldn&apos;t find this in the documents you can read, so I won&apos;t guess.
      </p>
      <div className="flex flex-wrap items-center gap-3">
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
        <span className="font-mono text-[11px] text-muted-foreground">
          Searched {plural(documentsSearched, "document", "documents")}
          {latencyMs === undefined ? null : ` · ${formatSeconds(latencyMs)}`}
        </span>
      </div>
      {requested ? (
        <p className="m-0 text-xs leading-4 text-muted-foreground">Admins see it under Unanswered questions.</p>
      ) : null}
    </Alert>
  );
}
