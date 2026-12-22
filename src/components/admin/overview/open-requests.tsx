"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { resolveRequestsAction } from "@/app/admin-insights-actions";
import { uploadHref } from "@/app/(app)/admin/overview/mappers";
import { UploadIcon } from "@/components/icons";
import type { OpenRequestsView, OpenRequestView } from "@/lib/contracts/admin-insights-view";
import type { RequestOutcome } from "@/lib/contracts/document-requests";
import { REQUEST_STATUS_LABEL } from "@/lib/labels";
import { rejectedAction } from "@/lib/rag/app-errors";
import { Button, ButtonLink } from "@/ui/button";
import { SectionHeader } from "@/ui/section-header";
import { TextTip } from "@/ui/tip";

import { ResolveRequestDialog } from "./resolve-request-dialog";

/** Rows before Show more, as in Unanswered questions. */
const SHOWN = 5;

function noticeOf(outcome: RequestOutcome, resolved: number): string {
  if (resolved === 0) return "Another admin already resolved this request.";
  return `${REQUEST_STATUS_LABEL[outcome]}. ${resolved === 1 ? "The person who asked sees" : `The ${resolved} people who asked see`} it in Library.`;
}

/** What people asked an admin for, however long ago, until someone says what came of it. */
export function OpenRequests({ requests }: { requests: OpenRequestsView }) {
  const router = useRouter();
  const [all, setAll] = useState(false);
  const [resolving, setResolving] = useState<OpenRequestView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Resolved here: their row goes at once, before the page is read again. An id is never used twice.
  const [resolved, setResolved] = useState<ReadonlySet<string>>(new Set());
  const items = requests.items.filter((item) => !item.requestIds.every((id) => resolved.has(id)));
  const shown = all ? items : items.slice(0, SHOWN);

  // The row that opened the dialog is gone, so focus goes to what happened to it.
  const noticeRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (notice) noticeRef.current?.focus();
  }, [notice, resolved]);

  async function resolve(item: OpenRequestView, outcome: RequestOutcome) {
    setBusy(true);
    setError(null);
    const result = await resolveRequestsAction({ ids: item.requestIds, outcome }).catch((cause: unknown) =>
      rejectedAction("resolve_requests", cause),
    );
    setBusy(false);
    if (!result.ok) {
      setError("Couldn't save the outcome. Try again.");
      return;
    }
    setResolving(null);
    setResolved((current) => new Set([...current, ...item.requestIds]));
    setNotice(noticeOf(outcome, result.data.resolved));
    router.refresh();
  }

  return (
    <section aria-label="Open requests" className="flex min-w-0 flex-col">
      <SectionHeader title="Open requests" />
      {notice ? (
        <p className="m-0 pt-3 text-sm leading-5 text-foreground-3 outline-none" ref={noticeRef} role="status" tabIndex={-1}>
          {notice}
        </p>
      ) : null}
      {items.length === 0 ? (
        <p className="m-0 py-3.5 text-sm leading-5 text-foreground-3">None open</p>
      ) : (
        <ul aria-label="Open requests" className="m-0 list-none p-0">
          {shown.map((item) => (
            <li className="flex items-center gap-4 border-b border-border py-3" key={item.requestIds[0]}>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <TextTip text={item.question}>
                  <span className="line-clamp-2 text-base leading-5 wrap-anywhere text-foreground">{item.question}</span>
                </TextTip>
                {item.askedAfter.length > 0 ? (
                  <TextTip text={item.askedAfter[0]}>
                    <span className="truncate text-xs leading-4 text-foreground-3">
                      Asked after: {item.askedAfter[0]}
                    </span>
                  </TextTip>
                ) : null}
                <span className="text-xs leading-4 text-muted-foreground">{item.meta}</span>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <ButtonLink
                  aria-label={`Add document for: ${item.question}`}
                  href={uploadHref(item.question)}
                  icon={<UploadIcon className="size-3.5" />}
                  size={32}
                >
                  Add document
                </ButtonLink>
                {requests.canResolve ? (
                  <Button
                    aria-label={`Resolve request: ${item.question}`}
                    onClick={() => {
                      setError(null);
                      setResolving(item);
                    }}
                    size={32}
                  >
                    Resolve
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {shown.length < items.length ? (
        <div className="-ml-3 pt-2">
          <Button onClick={() => setAll(true)} size={32} variant="ghost">
            {`Show ${items.length - SHOWN} more`}
          </Button>
        </div>
      ) : null}
      {resolving ? (
        <ResolveRequestDialog
          busy={busy}
          draftOpen={requests.draftOpen}
          error={error}
          item={resolving}
          onClose={() => setResolving(null)}
          onResolve={(outcome) => void resolve(resolving, outcome)}
        />
      ) : null}
    </section>
  );
}
