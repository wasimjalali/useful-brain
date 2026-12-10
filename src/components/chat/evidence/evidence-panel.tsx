"use client";

import { useEffect, useState } from "react";

import { ArrowRightIcon, CheckIcon, ChevronRightIcon, CopyIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { SegmentedTabsList } from "@/ui/segmented";
import { PassageSkeleton } from "@/ui/skeleton";
import type {
  CitedPassageView,
  EvidenceTab,
  HighlightRange,
  RetrievedPassageView,
} from "@/lib/contracts/chat-view";
import { Highlight } from "@/ui/highlight";
import { CitationChip } from "@/ui/citation-chip";

import { shortGenerationId } from "@/lib/labels";
import { useCitationBinding } from "./citation-link";
import { Inspector, InspectorActions, InspectorBody, InspectorClose, InspectorHeader, InspectorTitle } from "./inspector";
import { useScrollWhenActive } from "./use-scroll-when-active";
import { Tip } from "@/ui/tip";

function score(value: number | null | undefined): string {
  return value === null || value === undefined ? "n/a" : value.toFixed(3);
}

function PassageText({ text, highlights, active }: { text: string; highlights?: HighlightRange[]; active: boolean }) {
  const ranges = [...(highlights ?? [])]
    .filter((r) => r.end > r.start && r.start >= 0 && r.start < text.length)
    .sort((a, b) => a.start - b.start);
  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  ranges.forEach((range, index) => {
    const start = Math.max(range.start, cursor);
    const end = Math.min(range.end, text.length);
    if (end <= start) {
      return;
    }
    if (start > cursor) {
      nodes.push(text.slice(cursor, start));
    }
    nodes.push(
      <Highlight active={active} key={index}>
        {text.slice(start, end)}
      </Highlight>,
    );
    cursor = end;
  });
  if (cursor < text.length) {
    nodes.push(text.slice(cursor));
  }
  return (
    <p className="m-0 ml-[26px] text-[13px] leading-[21px] text-foreground-3 [text-wrap:pretty]">{nodes}</p>
  );
}

const DETAILS_KEY = "ub:retrieval-details-open";

function CopyChunkButton({ value }: { value: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") {
      return;
    }
    const timer = window.setTimeout(() => setState("idle"), 1500);
    return () => window.clearTimeout(timer);
  }, [state]);
  function copy() {
    try {
      const write = navigator.clipboard?.writeText(value);
      if (!write) {
        setState("failed");
        return;
      }
      write.then(
        () => setState("copied"),
        () => setState("failed"),
      );
    } catch {
      setState("failed");
    }
  }
  // The base ghost Button, shrunk to the glyph (and its word while it shows), with a 32px hit area around it.
  return (
    <Button
      aria-label="Copy chunk ID"
      className="relative h-auto gap-1 rounded-xs p-0.5 font-normal text-muted-foreground duration-[120ms] before:absolute before:-inset-2 before:content-[''] hover:bg-hover hover:text-foreground"
      onClick={copy}
      variant="ghost"
    >
      {state === "copied" ? <span className="text-[11px]">Copied</span> : null}
      {state === "failed" ? <span className="text-[11px]">Copy failed</span> : null}
      {state === "copied" ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
    </Button>
  );
}

function RetrievalDetails({ passage }: { passage: CitedPassageView }) {
  const [open, setOpen] = useState(() => {
    try {
      return window.localStorage.getItem(DETAILS_KEY) === "1";
    } catch {
      // Storage can be blocked. The disclosure then starts closed.
      return false;
    }
  });
  function change(next: boolean) {
    setOpen(next);
    try {
      window.localStorage.setItem(DETAILS_KEY, next ? "1" : "0");
    } catch {
      // Not remembering is fine.
    }
  }
  const scores = [
    ["Keyword", passage.keywordScore],
    ["Vector", passage.vectorScore],
    ["Rerank", passage.rerankScore],
  ] as const;
  return (
    <Collapsible className="ml-[26px] rounded-lg bg-fill" onOpenChange={change} open={open}>
      <CollapsibleTrigger className="ub-ring flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs leading-4 text-foreground-3">
        Retrieval details
        <ChevronRightIcon
          aria-hidden="true"
          className={`size-3.5 transition-transform duration-[160ms] ${open ? "rotate-90" : ""}`}
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-2 px-2.5 pb-2.5">
        <div className="grid grid-cols-3 rounded-md bg-card shadow-[0_0_0_1px_var(--app-edge)]">
          {scores.map(([label, value]) => (
            <div className="flex flex-col gap-px border-l border-border px-[9px] py-[7px] first:border-l-0" key={label}>
              <span className="text-[10.5px] text-muted-foreground">{label}</span>
              <span className="font-mono text-[13px] tabular-nums text-foreground">{score(value)}</span>
            </div>
          ))}
        </div>
        <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1 text-[11px] text-muted-foreground">
          <dt>Chunk</dt>
          <Tip text={passage.chunkId}>
            <dd className="m-0 truncate font-mono text-foreground-3">{passage.chunkId}</dd>
          </Tip>
          <CopyChunkButton value={passage.chunkId} />
          {passage.generation ? (
            <>
              <dt>Generation</dt>
              <Tip text={passage.generation}>
                <dd className="m-0 truncate font-mono text-foreground-3">{shortGenerationId(passage.generation)}</dd>
              </Tip>
              <span />
            </>
          ) : null}
        </dl>
      </CollapsibleContent>
    </Collapsible>
  );
}

function CitedRow({
  passage,
  isAdmin,
  onOpenDocument,
}: {
  passage: CitedPassageView;
  isAdmin: boolean;
  onOpenDocument: (n: number) => void;
}) {
  const { active, onHover, onClick } = useCitationBinding(passage.n);
  const ref = useScrollWhenActive<HTMLDivElement>(active);
  return (
    <div
      className="flex flex-col gap-2.5 px-5 py-5 first:pt-4"
      data-active={active ? "true" : undefined}
      data-passage={passage.n}
      ref={ref}
    >
      <div className="flex items-center gap-2">
        <CitationChip active={active} n={passage.display ?? passage.n} onClick={onClick} onHover={onHover} />
        <span className="truncate text-[13px] font-medium text-foreground">{passage.document}</span>
        <span className="truncate text-xs leading-4 text-muted-foreground">{passage.section}</span>
      </div>
      <PassageText active={active} highlights={passage.highlights} text={passage.text} />
      <button
        className="ub-ring ml-[26px] inline-flex w-max items-center gap-1 rounded-sm text-xs leading-4 font-medium text-foreground-3 transition-colors duration-[120ms] hover:text-foreground"
        onClick={() => onOpenDocument(passage.n)}
        type="button"
      >
        Open document
        <ArrowRightIcon className="size-3.5" />
      </button>
      {isAdmin ? <RetrievalDetails passage={passage} /> : null}
    </div>
  );
}

function RetrievedRow({ row, isAdmin }: { row: RetrievedPassageView; isAdmin: boolean }) {
  return (
    <div className="grid grid-cols-[18px_minmax(0,1fr)_auto] items-start gap-x-2.5 px-5 py-2.5 transition-colors duration-[120ms] hover:bg-fill">
      <span className="font-mono text-[11px] leading-[18px] text-muted-foreground">{row.rank}</span>
      <div className="flex min-w-0 flex-col gap-px">
        <span className="truncate text-[13px] font-medium leading-[18px] text-foreground">{row.document}</span>
        <span className="truncate text-xs leading-4 text-muted-foreground">{row.section}</span>
      </div>
      <div className="flex h-[18px] items-center gap-2">
        {row.cited ? <span className="text-xs leading-4 text-foreground-3">Cited</span> : null}
        {isAdmin ? <span className="font-mono text-[11px] text-foreground-3">{score(row.rerankScore)}</span> : null}
      </div>
    </div>
  );
}

export function EvidencePanel({
  cited,
  retrieved,
  tab,
  onTabChange,
  isAdmin,
  generation,
  rerankFloor,
  loading = false,
  onClose,
  onOpenDocument,
}: {
  cited: CitedPassageView[];
  retrieved: RetrievedPassageView[];
  tab: EvidenceTab;
  onTabChange: (tab: EvidenceTab) => void;
  isAdmin: boolean;
  generation?: string;
  rerankFloor?: number;
  loading?: boolean;
  onClose: () => void;
  /** Receives the citation number of the passage whose document should open. */
  onOpenDocument: (n: number) => void;
}) {
  return (
    <Inspector label="Evidence">
      <InspectorHeader>
        <InspectorTitle>Evidence</InspectorTitle>
        <InspectorActions>
          <InspectorClose label="Close evidence" onClick={onClose} />
        </InspectorActions>
      </InspectorHeader>
      <Tabs className="min-h-0 flex-1 gap-0" onValueChange={(value) => onTabChange(value as EvidenceTab)} value={tab}>
        <div className="px-5 pb-2">
          <SegmentedTabsList
            label="Evidence view"
            options={[
              { value: "cited", label: "Cited", count: cited.length },
              { value: "retrieved", label: "Retrieved", count: retrieved.length },
            ]}
          />
        </div>
        <TabsContent asChild value="cited">
          <InspectorBody>
            {loading ? (
              <div className="flex flex-col gap-6 px-5 py-4">
                <PassageSkeleton />
                <PassageSkeleton />
              </div>
            ) : (
              cited.map((passage, index) => (
                <div className={index > 0 ? "mx-5 border-t border-border" : undefined} key={passage.n}>
                  <div className={index > 0 ? "-mx-5" : undefined}>
                    <CitedRow isAdmin={isAdmin} onOpenDocument={onOpenDocument} passage={passage} />
                  </div>
                </div>
              ))
            )}
          </InspectorBody>
        </TabsContent>
        <TabsContent asChild value="retrieved">
          <InspectorBody>
            <div className="py-2">
              {retrieved.map((row) => (
                <RetrievedRow isAdmin={isAdmin} key={row.chunkId} row={row} />
              ))}
              {isAdmin && generation ? (
                <div className="mx-5 mt-2.5 border-t border-border pt-3 font-mono text-[11px] leading-[17px] text-muted-foreground">
                  Rerank score · floor {rerankFloor ?? "n/a"} · <Tip text={generation}>
                    <span>{shortGenerationId(generation)}</span>
                  </Tip>
                </div>
              ) : null}
            </div>
          </InspectorBody>
        </TabsContent>
      </Tabs>
    </Inspector>
  );
}
