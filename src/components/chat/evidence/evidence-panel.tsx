"use client";

import { useState } from "react";

import { ArrowRightIcon, ChevronRightIcon } from "@/components/icons";
import { Markdown } from "@/components/markdown/markdown";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { PassageSkeleton } from "@/ui/skeleton";
import type { CitedPassageView, HighlightRange, RetrievedPassageView } from "@/lib/contracts/chat-view";
import { Highlight } from "@/ui/highlight";
import { CitationChip } from "@/ui/citation-chip";
import { Tip } from "@/ui/tip";

import { shortGenerationId } from "@/lib/labels";
import { useCitationBinding } from "./citation-link";
import { CopyIdButton } from "./copy-id-button";
import { Inspector, InspectorActions, InspectorBody, InspectorClose, InspectorHeader, InspectorTitle } from "./inspector";
import { useScrollWhenActive } from "./use-scroll-when-active";

import "./reader.css";

/** A cited passage as Markdown (a table stays a table), the sentences the answer relied on highlighted in place. */
function PassageText({ text, highlights, active }: { text: string; highlights?: HighlightRange[]; active: boolean }) {
  return (
    <Markdown
      className="text-foreground-3"
      look="passage"
      marks={(highlights ?? []).map((range, id) => ({ kind: "highlight", start: range.start, end: range.end, id }))}
      renderers={{ highlight: (_id, _first, children) => <Highlight active={active}>{children}</Highlight> }}
      text={text}
    />
  );
}

function score(value: number | null | undefined): string {
  return value === null || value === undefined ? "n/a" : value.toFixed(3);
}

/** A disclosure line: its label, an optional count, and a chevron that turns when open. */
function DisclosureTrigger({
  label,
  count,
  open,
  admin = false,
}: {
  label: string;
  count?: number;
  open: boolean;
  /** An admin-only section: a stronger line with an Admin tag. */
  admin?: boolean;
}) {
  return (
    <CollapsibleTrigger className={`ub-disclosure ub-ring ${admin ? "ub-disclosure-strong" : ""}`}>
      <span className={`min-w-0 truncate text-left ${admin ? "flex-1" : ""}`}>{label}</span>
      {count !== undefined ? <span className="font-mono text-[11px] text-muted-foreground">{count}</span> : null}
      {admin ? <span className="ub-tag">Admin</span> : null}
      <ChevronRightIcon aria-hidden="true" className={`size-3.5 transition-transform duration-[160ms] ${open ? "rotate-90" : ""}`} />
    </CollapsibleTrigger>
  );
}

function CitedCard({ passage, onOpenDocument }: { passage: CitedPassageView; onOpenDocument: (n: number) => void }) {
  const { active, onHover, onClick } = useCitationBinding(passage.n);
  const ref = useScrollWhenActive<HTMLDivElement>(active);
  if (passage.hidden) {
    return (
      <div className="ub-evidence-card" data-active={active ? "true" : undefined} data-passage={passage.n} ref={ref}>
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="ub-cite pointer-events-none">{passage.display ?? passage.n}</span>
          <span className="min-w-0 flex-1 text-[13px] leading-[17px] text-foreground-3">{passage.document}</span>
        </div>
      </div>
    );
  }
  return (
    <div className="ub-evidence-card" data-active={active ? "true" : undefined} data-passage={passage.n} ref={ref}>
      <div className="flex min-w-0 items-center gap-2.5">
        <CitationChip active={active} n={passage.display ?? passage.n} onClick={onClick} onHover={onHover} />
        <span className="flex min-w-0 flex-1 flex-col leading-[17px]">
          <span className="truncate text-[13px] font-medium text-foreground">{passage.section}</span>
          <span className="truncate text-xs text-muted-foreground">{passage.document}</span>
        </span>
      </div>
      <PassageText active={active} highlights={passage.highlights} text={passage.text} />
      <button className="ub-evidence-open ub-ring" onClick={() => onOpenDocument(passage.n)} type="button">
        Open document
        <ArrowRightIcon className="size-3.5" />
      </button>
    </div>
  );
}

/** Passages the search read that the answer didn't cite, one line each; a line opens its document. */
function AlsoRead({ rows, onOpen }: { rows: RetrievedPassageView[]; onOpen: (row: RetrievedPassageView) => void }) {
  const [open, setOpen] = useState(false);
  if (rows.length === 0) return null;
  return (
    <Collapsible onOpenChange={setOpen} open={open}>
      <DisclosureTrigger count={rows.length} label="Also read, not cited" open={open} />
      <CollapsibleContent className="flex flex-col gap-px pt-1">
        {rows.map((row) => (
          <button
            className="ub-evidence-also ub-ring"
            disabled={!row.documentId}
            key={row.chunkId}
            onClick={() => onOpen(row)}
            type="button"
          >
            <span className="truncate text-[13px] text-foreground">{row.document}</span>
            <span className="truncate text-xs text-muted-foreground">{row.section}</span>
          </button>
        ))}
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * Admins only, collapsed by default: what the search returned, in rank order, with its rerank score, whether the
 * answer cited it, and its chunk id to copy.
 */
function RetrievalDetails({
  rows,
  mode,
  generation,
}: {
  rows: RetrievedPassageView[];
  mode: string;
  generation?: string;
}) {
  const [open, setOpen] = useState(false);
  const documents = new Set(rows.map((row) => row.documentId ?? row.document)).size;
  return (
    <Collapsible className="ub-evidence-admin" onOpenChange={setOpen} open={open}>
      <DisclosureTrigger admin label="Retrieval details" open={open} />
      <CollapsibleContent className="flex flex-col gap-2.5 pt-2">
        <p className="m-0 flex flex-wrap gap-x-3.5 text-xs text-foreground-3">
          <span>{mode}</span>
          <span>
            {rows.length} {rows.length === 1 ? "passage" : "passages"}
          </span>
          <span>
            {documents} {documents === 1 ? "document" : "documents"}
          </span>
        </p>
        <div aria-label="Retrieved passages" className="ub-retrieval" role="table">
          <div className="ub-retrieval-row ub-retrieval-head" role="row">
            <span role="columnheader">#</span>
            <span role="columnheader">Passage</span>
            <span className="text-right" role="columnheader">
              Score
            </span>
            <span role="columnheader">Used</span>
            <span role="columnheader">
              <span className="sr-only">Copy chunk ID</span>
            </span>
          </div>
          {rows.map((row) => (
            <div className="ub-retrieval-row" key={row.chunkId} role="row">
              <span className="font-mono text-muted-foreground" role="cell">
                {row.rank}
              </span>
              <span className="flex min-w-0 flex-col leading-4" role="cell">
                <span className="truncate">{row.section}</span>
                <span className="truncate text-[11.5px] text-muted-foreground">{row.document}</span>
              </span>
              <span className="text-right font-mono text-[11px] text-foreground-3" role="cell">
                {score(row.rerankScore)}
              </span>
              <span className={row.cited ? "font-medium text-foreground" : "text-muted-foreground"} role="cell">
                {row.cited ? "Cited" : "Read"}
              </span>
              <span role="cell">
                <CopyIdButton label="Copy chunk ID" value={row.chunkId} />
              </span>
            </div>
          ))}
        </div>
        {generation ? (
          <span className="text-[11.5px] text-muted-foreground">
            Generation{" "}
            <Tip text={generation}>
              <span className="font-mono">{shortGenerationId(generation)}</span>
            </Tip>
          </span>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * The evidence behind one answer: the cited passages, then what the search also read, collapsed. Admins also get
 * the retrieval details, collapsed too; members never see scores or ids.
 */
export function EvidencePanel({
  cited,
  retrieved,
  isAdmin,
  retrievalMode,
  generation,
  loading = false,
  onClose,
  onOpenDocument,
  onOpenRetrieved,
}: {
  cited: CitedPassageView[];
  retrieved: RetrievedPassageView[];
  isAdmin: boolean;
  /** The retrieval mode's name for the admin summary, e.g. "Keyword search". */
  retrievalMode?: string;
  generation?: string;
  loading?: boolean;
  onClose: () => void;
  /** Receives the citation number of the passage whose document should open. */
  onOpenDocument: (n: number) => void;
  /** Opens the document of a passage the answer didn't cite. */
  onOpenRetrieved: (row: RetrievedPassageView) => void;
}) {
  const also = retrieved.filter((row) => !row.cited);
  return (
    <Inspector label="Evidence">
      <InspectorHeader>
        <InspectorTitle>Evidence</InspectorTitle>
        <InspectorActions>
          <InspectorClose label="Close evidence" onClick={onClose} />
        </InspectorActions>
      </InspectorHeader>
      <InspectorBody>
        <div className="status-rise flex flex-col gap-2.5 px-4 pb-5" key={loading ? "loading" : "ready"}>
          {loading ? (
            <div className="flex flex-col gap-6 px-1 py-2">
              <PassageSkeleton />
              <PassageSkeleton />
            </div>
          ) : (
            <>
              <h3 className="m-0 px-1 text-xs leading-4 font-normal text-muted-foreground">Cited in this answer</h3>
              {cited.map((passage) => (
                <CitedCard key={passage.n} onOpenDocument={onOpenDocument} passage={passage} />
              ))}
              <AlsoRead onOpen={onOpenRetrieved} rows={also} />
              {isAdmin && retrieved.length > 0 ? (
                <RetrievalDetails generation={generation} mode={retrievalMode ?? "Search"} rows={retrieved} />
              ) : null}
            </>
          )}
        </div>
      </InspectorBody>
    </Inspector>
  );
}
