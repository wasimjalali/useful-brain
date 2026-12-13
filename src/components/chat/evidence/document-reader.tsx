"use client";

import type { ReactNode } from "react";

import { ArrowLeftIcon, ExternalLinkIcon, GlobeIcon } from "@/components/icons";
import { Markdown } from "@/components/markdown/markdown";
import { CitationChip } from "@/ui/citation-chip";
import { Highlight } from "@/ui/highlight";
import { Skeleton } from "@/ui/skeleton";
import type { ReaderDocumentView, ReaderMarkView, ReaderSectionView } from "@/lib/contracts/chat-view";

import { useCitationBinding } from "./citation-link";
import {
  Inspector,
  InspectorAction,
  InspectorActions,
  InspectorBody,
  InspectorClose,
  InspectorHeader,
  InspectorTitle,
} from "./inspector";
import { useScrollWhenActive } from "./use-scroll-when-active";

/**
 * One piece of a relied-on span (a span that crosses cells or bold text is
 * drawn in pieces). Its first piece carries the chip and is what scrolls into
 * view when the reader opens on its citation.
 */
function SpanPiece({
  mark,
  first,
  activeN,
  children,
}: {
  mark: ReaderMarkView;
  first: boolean;
  activeN: number | null;
  children: ReactNode;
}) {
  const n = mark.citation;
  const { active, onHover, onClick } = useCitationBinding(n);
  const strong = active || n === activeN;
  const ref = useScrollWhenActive<HTMLSpanElement>(first && n === activeN);
  if (!first) return <Highlight active={strong}>{children}</Highlight>;
  return (
    // A span that starts inside a link puts its chip there: a click on the chip never follows the link.
    <span onClick={(event) => (event.target as Element).closest("button") && event.preventDefault()} ref={ref}>
      <CitationChip active={strong} n={mark.display ?? n} onClick={onClick} onHover={onHover} style={{ marginRight: 4 }} />
      <Highlight active={strong}>{children}</Highlight>
    </span>
  );
}

function Section({ section, activeN }: { section: ReaderSectionView; activeN: number | null }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="m-0 text-[13px] font-semibold leading-5 text-foreground">{section.heading}</h3>
      <Markdown
        className="text-foreground-3"
        look="reader"
        marks={section.marks.map((mark, id) => ({ kind: "highlight", start: mark.start, end: mark.end, id }))}
        renderers={{
          highlight: (id, first, children) => {
            const mark = section.marks[id];
            // Only the section's own marks draw; anything else is its words.
            if (!mark) return children;
            return (
              <SpanPiece activeN={activeN} first={first} mark={mark}>
                {children}
              </SpanPiece>
            );
          },
        }}
        text={section.text}
      />
    </section>
  );
}

export function DocumentReader({
  doc,
  activeN,
  loading = false,
  unavailable,
  onBack,
  onClose,
  onOpenInLibrary,
}: {
  doc: ReaderDocumentView;
  /** Citation number the reader opened for; its span is strong and scrolled into view. */
  activeN: number | null;
  loading?: boolean;
  /** Quiet message shown instead of the body when the document can't be shown. */
  unavailable?: string;
  /** Omitted when there is no evidence to go back to. */
  onBack?: () => void;
  onClose: () => void;
  onOpenInLibrary: () => void;
}) {
  return (
    <Inspector label="Document">
      <InspectorHeader className="gap-1.5 pl-2.5">
        {onBack ? <InspectorAction icon={ArrowLeftIcon} label="Back to evidence" onClick={onBack} /> : null}
        <InspectorTitle className={`min-w-0 flex-1 truncate ${onBack ? "" : "pl-2.5"}`}>{doc.title}</InspectorTitle>
        <InspectorActions className="gap-1.5">
          <InspectorAction icon={ExternalLinkIcon} label="Open in Library" onClick={onOpenInLibrary} />
          <InspectorClose onClick={onClose} />
        </InspectorActions>
      </InspectorHeader>
      {unavailable ? null : (
        <dl className="m-0 grid shrink-0 grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 px-5 pb-4 pt-0.5 text-xs leading-4">
          <dt className="text-muted-foreground">Version</dt>
          <dd className="m-0 text-foreground">{doc.version}</dd>
          <dt className="text-muted-foreground">Effective</dt>
          <dd className="m-0 text-foreground">{doc.effective}</dd>
          <dt className="text-muted-foreground">Readable by</dt>
          <dd className="m-0 inline-flex items-center gap-[5px] text-foreground">
            {doc.readableBy.everyone ? <GlobeIcon className="size-[13px]" /> : null}
            {doc.readableBy.label}
          </dd>
          <dt className="text-muted-foreground">Owner</dt>
          <dd className="m-0 text-foreground">{doc.owner}</dd>
        </dl>
      )}
      <div className="mx-5 h-px shrink-0 bg-border" />
      <InspectorBody>
        <div className="flex flex-col gap-5 px-5 pb-6 pt-5">
          {unavailable ? (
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
            doc.sections.map((section, index) => <Section activeN={activeN} key={`${index}:${section.heading}`} section={section} />)
          )}
        </div>
      </InspectorBody>
    </Inspector>
  );
}
