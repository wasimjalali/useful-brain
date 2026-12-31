"use client";

import { FilePlusIcon } from "@/components/icons";
import { requestRetentionLine, type ChatRetention } from "@/lib/contracts/chat-retention";
import type { OwnRequest } from "@/lib/contracts/document-requests";
import { utcDayLabel } from "@/lib/format";
import { REQUEST_STATUS_LABEL } from "@/lib/labels";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { RetryAlert } from "@/ui/retry-alert";
import { StatusLabel } from "@/ui/status-label";
import { TextTip } from "@/ui/tip";

/** Fixed copy: an outcome never names a document, because the person may not be allowed to read it. */
function newsOf(request: OwnRequest): string {
  const day = utcDayLabel(request.resolvedAt ?? request.createdAt);
  switch (request.status) {
    case "answered":
      return `Marked answered ${day}. Ask again to see what you can read now.`;
    case "declined":
      return `Declined by an admin ${day}`;
    case "open":
      return `Requested ${day}, waiting for an admin`;
  }
}

/** What the person asked for and what came of it, the latest news first. Null: the list couldn't load. */
export function YourRequests({
  requests,
  keptFor,
  onAskAgain,
}: {
  requests: OwnRequest[] | null;
  /** How long requests are kept, or null: for good. Under a rule an empty list may have had some. */
  keptFor: ChatRetention;
  /** Puts the question, in their own words, in a chat's field. */
  onAskAgain: (request: OwnRequest) => void;
}) {
  if (!requests) {
    return <RetryAlert>{"Couldn't load your requests."}</RetryAlert>;
  }
  if (requests.length === 0) {
    return (
      <EmptyState
        description={`When an answer or a search comes up empty, you can request the document. What happens to it shows here.${keptFor === null ? "" : ` ${requestRetentionLine(keptFor)}`}`}
        icon={<FilePlusIcon />}
        title={keptFor === null ? "No requests yet" : "No requests here now"}
      />
    );
  }
  return (
    <>
      {keptFor === null ? null : <p className="m-0 pb-2 text-xs leading-4 text-muted-foreground">{requestRetentionLine(keptFor)}</p>}
      <ul aria-label="Your requests" className="m-0 list-none p-0">
        {requests.map((request) => (
          <li className="flex items-center gap-4 border-b border-border py-3 max-md:flex-wrap max-md:gap-y-2" key={request.id}>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5 max-md:basis-full">
              <TextTip text={request.question}>
                <span className="line-clamp-2 text-base leading-5 wrap-anywhere text-foreground max-md:line-clamp-none">{request.question}</span>
              </TextTip>
              <span className="text-xs leading-4 text-muted-foreground">{newsOf(request)}</span>
            </div>
            <StatusLabel tone={request.status === "answered" ? "success" : "neutral"}>
              {REQUEST_STATUS_LABEL[request.status]}
            </StatusLabel>
            {request.status === "open" ? null : (
              <Button aria-label={`Ask again: ${request.question}`} onClick={() => onAskAgain(request)} size={32}>
                Ask again
              </Button>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
