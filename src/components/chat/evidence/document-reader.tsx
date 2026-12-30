"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";

import {
  ArrowLeftIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  EllipsisIcon,
  GlobeIcon,
  LinkIcon,
  Maximize2Icon,
  MessageSquareIcon,
  Minimize2Icon,
} from "@/components/icons";
import { Markdown } from "@/components/markdown/markdown";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button, IconButton } from "@/ui/button";
import { CitationChip } from "@/ui/citation-chip";
import { Highlight } from "@/ui/highlight";
import { InlineAlert } from "@/ui/inline-alert";
import { ScrollPane } from "@/ui/scroll-pane";
import { Skeleton } from "@/ui/skeleton";
import { Tip } from "@/ui/tip";
import type { ReaderDocumentView, ReaderMarkView, ReaderSectionView } from "@/lib/contracts/chat-view";

import { isImageFile, pipeTables } from "@/lib/ingest/pipe-tables";

import { useCitationBinding } from "./citation-link";
import { ReviewOverdue } from "./review-overdue";
import { Inspector, InspectorAction, InspectorActions, InspectorClose, InspectorHeader } from "./inspector";
import { ReaderContents, type ContentsEntry } from "./reader-contents";
import { useCitationWins } from "./use-citation-wins";
import { useKeepPlace } from "./use-keep-place";
import { scrollToStart, useScrollWhenActive } from "./use-scroll-when-active";

import "./reader.css";

/** A citation the document holds a stored span for, in reading order: what the stepper steps through. */
export type ReaderCitation = {
  n: number;
  display: number;
  section: number;
  heading: string;
  /** Where its first span starts in the section's text. */
  start: number;
};

export function readerCitations(doc: ReaderDocumentView): ReaderCitation[] {
  const seen = new Set<number>();
  const out: ReaderCitation[] = [];
  doc.sections.forEach((section, index) => {
    for (const mark of [...section.marks].sort((a, b) => a.start - b.start)) {
      if (seen.has(mark.citation)) continue;
      seen.add(mark.citation);
      out.push({ n: mark.citation, display: mark.display ?? mark.citation, section: index, heading: section.heading, start: mark.start });
    }
  });
  return out;
}

/** The section a heading names, matched without case or extra spaces; -1 when none does. */
export function sectionIndex(doc: ReaderDocumentView, heading: string): number {
  const want = heading.trim().replace(/\s+/g, " ").toLowerCase();
  return doc.sections.findIndex((section) => section.heading.trim().replace(/\s+/g, " ").toLowerCase() === want);
}

/**
 * One piece of a stored span (a span that crosses cells or bold text is drawn in pieces). Its first piece carries
 * the citation number in the left margin. `landing` marks the span the reader scrolls to: a citation can have several,
 * and the reader opens at the first.
 */
function SpanPiece({
  mark,
  first,
  activeN,
  landing,
  visit,
  onPick,
  children,
}: {
  mark: ReaderMarkView;
  first: boolean;
  landing: boolean;
  activeN: number | null;
  visit: number;
  onPick: (n: number) => void;
  children: ReactNode;
}) {
  const n = mark.citation;
  const { active, onHover } = useCitationBinding(n);
  const strong = active || n === activeN;
  const ref = useScrollWhenActive<HTMLSpanElement>(first && landing, { block: "start", visit });
  if (!first) return <Highlight active={strong}>{children}</Highlight>;
  return (
    // A span that starts inside a link puts its number there: a click on the number never follows the link.
    <span
      className="ub-reader-passage"
      data-landing={landing ? "" : undefined}
      onClick={(event) => (event.target as Element).closest("button") && event.preventDefault()}
      ref={ref}
    >
      <CitationChip
        active={strong}
        variant="margin"
        n={mark.display ?? n}
        onClick={() => onPick(n)}
        onHover={onHover}
      />
      <Highlight active={strong}>{children}</Highlight>
    </span>
  );
}

function Section({
  index,
  section,
  activeN,
  landing,
  visit,
  onPick,
  picture,
}: {
  index: number;
  section: ReaderSectionView;
  /** The text was read from a picture: bare "a | b" rows indexed before uploads wrote them as tables show as one. */
  picture: boolean;
  activeN: number | null;
  /** Where the current citation's first span starts, when it's in this section. */
  landing: number | null;
  visit: number;
  onPick: (n: number) => void;
}) {
  const tables = picture ? pipeTables(section.text) : null;
  return (
    <section className="ub-reader-section" data-section={index}>
      <h3 className="ub-reader-h3">{section.heading}</h3>
      {/* Only a draft's copy has these: search reads the text under headings, never a heading alone. */}
      {section.text === "" ? <p className="m-0 text-xs leading-4 text-muted-foreground">Not searched</p> : null}
      <Markdown
        className="text-foreground"
        look="reader"
        marks={section.marks.map((mark, id) => ({
          kind: "highlight",
          start: tables?.at(mark.start, "start") ?? mark.start,
          end: tables?.at(mark.end, "end") ?? mark.end,
          id,
        }))}
        renderers={{
          highlight: (id, first, children) => {
            const mark = section.marks[id];
            // Only the section's own marks draw; anything else is its words.
            if (!mark) return children;
            return (
              <SpanPiece
                activeN={activeN}
                first={first}
                landing={mark.citation === activeN && mark.start === landing}
                mark={mark}
                onPick={onPick}
                visit={visit}
              >
                {children}
              </SpanPiece>
            );
          },
        }}
        text={tables?.text ?? section.text}
      />
    </section>
  );
}

/**
 * Previous and next through the document's cited passages, with the current one's number and section. Opened with no
 * current citation it shows the count, Next goes to the first and Previous to the last. A polite live region announces
 * the citation it lands on.
 */
function CitationStepper({
  citations,
  activeN,
  onPick,
}: {
  citations: ReaderCitation[];
  activeN: number | null;
  onPick: (n: number) => void;
}) {
  const at = citations.findIndex((citation) => citation.n === activeN);
  const current = at >= 0 ? citations[at] : null;
  const total = citations.length;
  const step = (by: number) => {
    const from = at >= 0 ? at : by > 0 ? -1 : 0;
    onPick(citations[(from + by + total) % total].n);
  };
  // Nowhere else to go: the only citation is already the current one.
  const stuck = current !== null && total < 2;
  const count = `${total} ${total === 1 ? "citation" : "citations"}`;
  return (
    <div aria-label="Citations" className="ub-reader-stepper" role="group">
      <IconButton aria-label="Previous citation" disabled={stuck} onClick={() => step(-1)}>
        <ChevronLeftIcon className="size-4" />
      </IconButton>
      <span aria-hidden="true" className="flex min-w-0 items-center gap-2 px-1.5 text-[12.5px] leading-4">
        {current ? (
          <>
            <span className="ub-cite" data-active="true">
              {current.display}
            </span>
            <span className="min-w-0 truncate">{current.heading}</span>
            <span className="font-mono text-[11px] text-muted-foreground">
              {at + 1}/{total}
            </span>
          </>
        ) : (
          <span className="text-muted-foreground">{count}</span>
        )}
      </span>
      <IconButton aria-label="Next citation" disabled={stuck} onClick={() => step(1)}>
        <ChevronRightIcon className="size-4" />
      </IconButton>
      <span aria-atomic="true" aria-live="polite" className="sr-only">
        {current ? `Citation ${current.display}, ${at + 1} of ${total}: ${current.heading}` : count}
      </span>
    </div>
  );
}

/** The expanded reader's side column: the document's details as a hairline key-value list. */
function DetailsColumn({ doc, extra }: { doc: ReaderDocumentView; extra?: ReactNode }) {
  return (
    <aside aria-label="About this document" className="ub-reader-about">
      <section className="flex flex-col gap-2.5">
        <h3 className="m-0 text-[13px] leading-5 font-semibold">Details</h3>
        <dl className="ub-kv">
          <dt>Readable by</dt>
          <dd>
            {doc.readableBy.everyone ? <GlobeIcon className="size-[13px] shrink-0" /> : null}
            <span>{doc.readableBy.label}</span>
          </dd>
          <dt>Owner</dt>
          <dd>
            <span>{doc.owner}</span>
          </dd>
          <dt>Version</dt>
          <dd>
            <span>{doc.version}</span>
          </dd>
          <dt>Effective</dt>
          <dd>
            <span className="ub-kv-wrap">{doc.effective}</span>
          </dd>
          {doc.effectiveNow ? (
            <>
              <dt>Effective now</dt>
              <dd>
                <span>{doc.effectiveNow}</span>
              </dd>
            </>
          ) : null}
          <dt>Review by</dt>
          <dd className="flex-wrap">
            <span>{doc.reviewBy}</span>
            {doc.reviewOverdue ? <ReviewOverdue /> : null}
          </dd>
          <dt>File</dt>
          <dd>
            <span className="ub-kv-wrap font-mono text-[11.5px]">{doc.fileName}</span>
          </dd>
        </dl>
      </section>
      {extra}
    </aside>
  );
}

export type DocumentReaderProps = {
  doc: ReaderDocumentView;
  /** The citation the reader is on: its span is strong and scrolled into view. Null when opened without one. */
  activeN: number | null;
  /** Moves the reader to another of its citations (the stepper and the numbers in the margin). */
  onActiveChange?: (n: number) => void;
  /** Changes each time a citation is picked, so picking the current one again goes back to its span. */
  visit?: number;
  /** A section heading to open at: search's, or the cited one. Ignored when the current citation has a span to go to. */
  section?: string | null;
  loading?: boolean;
  /** Quiet message shown instead of the body when the document can't be shown. */
  unavailable?: string;
  /** The way on from `unavailable`: Retry or Sign in. Omit for a document that isn't there to read. */
  unavailableAction?: { label: string; onClick: () => void };
  /** Expanded, the reader takes the stage's place and shows the details column. Omit to offer no expand. */
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  /** Starts a chat scoped to this document (shown expanded, and where there's no expand to offer). */
  onAsk?: () => void;
  onCopyLink?: () => void;
  /** Admin-only extras for the details column (the Index disclosure). */
  adminDetails?: ReactNode;
  /** Omitted when there is no evidence to go back to. */
  onBack?: () => void;
  onClose: () => void;
};

/**
 * The document reader: the document's extracted text with the answer's stored spans highlighted, its contents in a
 * popover from the header and, when it holds cited spans, a stepper through them in a footer bar. Beside the page it
 * stays quiet (title and stepper); expanded, it shows the document's details beside the text.
 */
export function DocumentReader({
  doc,
  activeN,
  onActiveChange = () => {},
  visit = 0,
  section = null,
  loading = false,
  unavailable,
  unavailableAction,
  expanded = false,
  onExpandedChange,
  onAsk,
  onCopyLink,
  adminDetails,
  onBack,
  onClose,
}: DocumentReaderProps) {
  const pane = useRef<HTMLDivElement>(null);
  const article = useRef<HTMLElement>(null);
  const [current, setCurrent] = useState(0);
  const titleId = useId();
  const ready = !loading && !unavailable;
  const citations = useMemo(() => readerCitations(doc), [doc]);
  const target = citations.find((citation) => citation.n === activeN) ?? null;
  const hasTarget = target !== null;

  const viewport = () => pane.current?.querySelector<HTMLElement>("[data-slot='scroll-area-viewport']") ?? null;
  const sectionElement = (index: number) => pane.current?.querySelector<HTMLElement>(`[data-section="${index}"]`) ?? null;

  function goTo(index: number) {
    const target = sectionElement(index);
    if (target) scrollToStart(target);
    setCurrent(index);
  }

  // A sheet focuses its first button, whose hint would open by itself and take the first Escape: focus the text.
  useEffect(() => {
    const text = article.current;
    if (!text?.closest("[role='dialog']")) return;
    // Nobody moved focus here, so it shows no ring until it comes back by keyboard.
    text.dataset.opened = "";
    text.focus({ preventScroll: true });
  }, []);

  // Scrollspy: the current section is the last one whose top has passed near the top of the view.
  useEffect(() => {
    const scroller = viewport();
    if (!ready || !scroller) return;
    function onScroll() {
      const top = scroller!.getBoundingClientRect().top;
      let next = 0;
      scroller!.querySelectorAll<HTMLElement>("[data-section]").forEach((element) => {
        if (element.getBoundingClientRect().top - top <= 96) next = Number(element.dataset.section);
      });
      setCurrent(next);
    }
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", onScroll);
  }, [ready, doc]);

  // Open at a section, once per document, section and visit, unless the current citation's own span scrolls into view.
  const opened = useRef<string | null>(null);
  useEffect(() => {
    // Another document is on its way: coming back to this one opens at its section again.
    if (!ready) opened.current = null;
    if (!ready || !section || hasTarget) return;
    const key = `${doc.title}|${section}|${visit}`;
    if (opened.current === key) return;
    opened.current = key;
    const index = sectionIndex(doc, section);
    if (index < 0) return;
    sectionElement(index)?.scrollIntoView?.({ block: "start" });
    // Follows the DOM scroll it just made.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCurrent(index);
  }, [ready, hasTarget, section, visit, doc]);

  // After the scrolls above: a place picked while the reader still scrolls is where it ends up.
  const sectionAt = section ? sectionIndex(doc, section) : -1;
  const place = hasTarget ? "[data-landing]" : sectionAt >= 0 ? `[data-section="${sectionAt}"]` : null;
  useCitationWins(pane, ready ? place : null, `${doc.title}|${target?.n ?? ""}|${visit}`);

  useKeepPlace(pane, ready, target ? `${doc.title}|${target.n}` : doc.title);

  const entries: ContentsEntry[] = doc.sections.map((entry, index) => ({
    heading: entry.heading,
    citation: citations.find((citation) => citation.section === index)?.display ?? null,
    current: index === current,
  }));
  const stepper = ready && citations.length > 0;

  return (
    <Inspector label="Document">
      <div className="ub-reader" data-expanded={expanded ? "true" : undefined} ref={pane}>
        <InspectorHeader className={`gap-1 ${onBack ? "pl-2.5" : "pl-5"} ${expanded ? "ub-reader-head-rule" : ""}`}>
          {onBack ? (
            <Tip text="Back to evidence">
              <InspectorAction icon={ArrowLeftIcon} label="Back to evidence" onClick={onBack} />
            </Tip>
          ) : null}
          <span className="min-w-0 flex-1 truncate text-sm leading-5 font-semibold text-foreground">{doc.title}</span>
          <InspectorActions className="gap-1">
            {/* A document that can't be shown has nothing to ask about, expand or share. */}
            {unavailable ? null : onAsk && expanded ? (
              <Button icon={<MessageSquareIcon className="size-4" />} onClick={onAsk} size={32}>
                Ask about this
              </Button>
            ) : onAsk && !onExpandedChange ? (
              // The sheet is narrow: a glyph leaves the title its room.
              <Tip text="Ask about this">
                <IconButton aria-label="Ask about this" onClick={onAsk}>
                  <MessageSquareIcon className="size-4" />
                </IconButton>
              </Tip>
            ) : null}
            {ready && doc.sections.length > 1 ? <ReaderContents entries={entries} onPick={goTo} /> : null}
            {onExpandedChange && (expanded || !unavailable) ? (
              expanded ? (
                <Tip text="Collapse">
                  <InspectorAction icon={Minimize2Icon} label="Collapse" onClick={() => onExpandedChange(false)} />
                </Tip>
              ) : (
                <Tip text="Expand">
                  <InspectorAction icon={Maximize2Icon} label="Expand" onClick={() => onExpandedChange(true)} />
                </Tip>
              )
            ) : null}
            {!unavailable && (onCopyLink || doc.originalHref) ? (
              <DropdownMenu modal={false}>
                <Tip text="More">
                  <DropdownMenuTrigger asChild>
                    <IconButton aria-label="More">
                      <EllipsisIcon className="size-4" />
                    </IconButton>
                  </DropdownMenuTrigger>
                </Tip>
                <DropdownMenuContent align="end">
                  {onCopyLink ? (
                    <DropdownMenuItem onSelect={onCopyLink}>
                      <LinkIcon className="size-4" />
                      {activeN !== null ? "Copy link to passage" : "Copy link"}
                    </DropdownMenuItem>
                  ) : null}
                  {doc.originalHref ? (
                    <DropdownMenuItem asChild>
                      {/* `download` keeps the app on screen whatever the answer; the server names the file. */}
                      <a download href={doc.originalHref}>
                        <DownloadIcon className="size-4" />
                        Download original
                      </a>
                    </DropdownMenuItem>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
            <Tip text="Close document">
              <InspectorClose label="Close document" onClick={onClose} />
            </Tip>
          </InspectorActions>
        </InspectorHeader>

        <div className="ub-reader-body">
          <div className="ub-reader-text">
            <ScrollPane className="flex-1">
              {/* Focusable so the keyboard can scroll the text: a document with no citations has nothing else to focus. One
                  that can't be shown has nothing to scroll, but keeps the focus a sheet gave it. */}
              <article
                aria-labelledby={titleId}
                className="ub-reader-article ub-ring-inset"
                onBlur={(event) => delete event.currentTarget.dataset.opened}
                ref={article}
                tabIndex={unavailable ? -1 : 0}
              >
                <div className="flex flex-col items-start gap-2.5">
                  <h2 className="ub-reader-title" id={titleId}>
                    {doc.title}
                  </h2>
                  {/* The details column has the date. A window too narrow for Expand never shows that column. */}
                  {ready && !expanded && !onExpandedChange ? (
                    <p className="m-0 text-xs leading-4 text-muted-foreground">
                      Effective: {doc.effective}
                      {doc.effectiveNow ? `, now ${doc.effectiveNow}` : null}
                    </p>
                  ) : null}
                  {/* Expanded, the details column says it beside the date. */}
                  {ready && !expanded && doc.reviewOverdue ? <ReviewOverdue /> : null}
                </div>
                {unavailable && unavailableAction ? (
                  <div className="self-stretch">
                    <InlineAlert
                      action={{
                        ...unavailableAction,
                        // Retry takes its button away: focus moves to the text first, not to the page body.
                        onClick: () => {
                          article.current?.focus({ preventScroll: true });
                          unavailableAction.onClick();
                        },
                      }}
                    >
                      {unavailable}
                    </InlineAlert>
                  </div>
                ) : unavailable ? (
                  <p className="m-0 text-[13px] leading-5 text-foreground-3" role="status">
                    {unavailable}
                  </p>
                ) : loading ? (
                  <div aria-busy="true" className="flex flex-col gap-2.5">
                    <Skeleton height={10} />
                    <Skeleton height={10} width="94%" />
                    <Skeleton height={10} width="70%" />
                  </div>
                ) : (
                  doc.sections.map((entry, index) => (
                    <Section
                      activeN={activeN}
                      index={index}
                      key={`${index}:${entry.heading}`}
                      landing={target?.section === index ? target.start : null}
                      onPick={onActiveChange}
                      picture={isImageFile(doc.fileName)}
                      section={entry}
                      visit={visit}
                    />
                  ))
                )}
              </article>
            </ScrollPane>
            {stepper ? <CitationStepper activeN={activeN} citations={citations} onPick={onActiveChange} /> : null}
          </div>
          {expanded && ready ? <DetailsColumn doc={doc} extra={adminDetails} /> : null}
        </div>
      </div>
    </Inspector>
  );
}
