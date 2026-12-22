"use client";

import { useState } from "react";

import { ChevronRightIcon } from "@/components/icons";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { shortGenerationId } from "@/lib/labels";
import { Tip } from "@/ui/tip";

import { CopyIdButton } from "./copy-id-button";

/**
 * Admins only, in the expanded reader's details column and collapsed by default: how the document is indexed. The
 * generation shows when the reader came from an answer, whose snapshot names it.
 */
export function ReaderIndex({
  documentId,
  chunkCount,
  generation,
  retrievalMode,
}: {
  documentId: string;
  /** The live version's; absent until the document has loaded. */
  chunkCount?: number;
  generation?: string;
  retrievalMode: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible className="flex flex-col gap-2.5 border-t border-border pt-4" onOpenChange={setOpen} open={open}>
      <CollapsibleTrigger className="ub-disclosure ub-disclosure-strong ub-ring">
        <span className="min-w-0 flex-1 text-left">Index</span>
        <span className="ub-tag">Admin</span>
        <ChevronRightIcon aria-hidden="true" className={`size-3.5 transition-transform duration-[160ms] ${open ? "rotate-90" : ""}`} />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <dl className="ub-kv">
          <dt>Retrieval</dt>
          <dd>
            <span>{retrievalMode}</span>
          </dd>
          {generation ? (
            <>
              <dt>Generation</dt>
              <dd>
                <Tip text={generation}>
                  <span className="font-mono text-[11px]">{shortGenerationId(generation)}</span>
                </Tip>
              </dd>
            </>
          ) : null}
          {chunkCount !== undefined ? (
            <>
              <dt>Chunks</dt>
              <dd>
                <span>{chunkCount}</span>
              </dd>
            </>
          ) : null}
          <dt>Document ID</dt>
          <dd>
            <span className="font-mono text-[11px]">{documentId}</span>
            <span className="ml-auto shrink-0">
              <CopyIdButton label="Copy document ID" value={documentId} />
            </span>
          </dd>
        </dl>
      </CollapsibleContent>
    </Collapsible>
  );
}
