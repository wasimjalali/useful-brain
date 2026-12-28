"use client";

import type { ReactNode } from "react";

import type { ToFixRowView } from "@/lib/contracts/to-fix-view";
import { TextTip } from "@/ui/tip";

/** One row per problem: what it is and who it affects, then its one next step. */
export function ToFixList({
  label,
  rows,
  onOpenDocument,
  actions,
}: {
  label: string;
  rows: ToFixRowView[];
  /** Opens a document beside the list, to check it before saying anything about it. */
  onOpenDocument: (documentId: string, title: string) => void;
  /** A row's next step and menu. Nothing for a row that only waits. */
  actions?: (row: ToFixRowView) => ReactNode;
}) {
  return (
    <ul aria-label={label} className="m-0 list-none p-0">
      {rows.map((row) => (
        <li className="flex items-center gap-4 border-b border-border py-3.5 max-md:flex-wrap max-md:gap-y-2" key={row.id}>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5 max-md:basis-full">
            {row.kind === "overdue" ? (
              <button
                className="ub-ring max-w-full self-start truncate rounded-sm text-left text-base leading-5 text-foreground hover:underline"
                onClick={() => onOpenDocument(row.documentId, row.title)}
                type="button"
              >
                {row.title}
              </button>
            ) : (
              <TextTip text={row.title}>
                <span className="line-clamp-2 text-base leading-5 wrap-anywhere text-foreground">{row.title}</span>
              </TextTip>
            )}
            {row.kind === "question" && row.askedAfter.length > 0 ? (
              <TextTip text={row.askedAfter[0]}>
                <span className="truncate text-xs leading-4 text-foreground-3">Asked after: {row.askedAfter[0]}</span>
              </TextTip>
            ) : null}
            <span className="truncate text-xs leading-4 text-muted-foreground">
              <span className="text-foreground-3">{row.problem}</span>
              {` · ${row.meta}`}
            </span>
          </div>
          {actions ? <div className="flex shrink-0 items-center gap-1">{actions(row)}</div> : null}
        </li>
      ))}
    </ul>
  );
}
