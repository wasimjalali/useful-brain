"use client";

import { FileTextIcon } from "@/components/icons";
import type { SourceRefView } from "@/lib/contracts/chat-view";

import { useAnyCitationActive, useCitationBinding } from "../evidence/citation-link";

/** The cited sources grouped by document, in the order the answer first cites each. */
export function groupSources(sources: SourceRefView[]): { key: string; document: string; refs: SourceRefView[] }[] {
  const groups: { key: string; document: string; refs: SourceRefView[] }[] = [];
  for (const source of sources) {
    const key = source.documentId ?? source.document;
    const group = groups.find((candidate) => candidate.key === key);
    if (group) group.refs.push(source);
    else groups.push({ key, document: source.document, refs: [source] });
  }
  for (const group of groups) group.refs.sort((a, b) => (a.display ?? a.n) - (b.display ?? b.n));
  return groups;
}

function MiniCitation({ source }: { source: SourceRefView }) {
  const { active, onHover, onClick } = useCitationBinding(source.n);
  const n = source.display ?? source.n;
  return (
    <button
      aria-label={`Open citation ${n}: ${source.section}`}
      className="ub-source-n ub-ring"
      data-active={active ? "true" : undefined}
      onBlur={() => onHover(false)}
      onClick={onClick}
      onFocus={() => onHover(true)}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      type="button"
    >
      {n}
    </button>
  );
}

/** The sources the person can't read any more, as one pill: saying which numbers share a document would tell. */
function HiddenPill({ document, refs }: { document: string; refs: SourceRefView[] }) {
  return (
    <div aria-label={`Source: ${document}`} className="ub-source ub-source-hidden" role="group">
      <span className="ub-source-text">{document}</span>
      <span aria-hidden="true" className="ub-source-rule" />
      {refs.map((ref) => (
        <span className="ub-source-n" key={ref.n}>
          {ref.display ?? ref.n}
        </span>
      ))}
    </div>
  );
}

function SourcePill({ document, refs }: { document: string; refs: SourceRefView[] }) {
  // The document's name opens the reader at its first citation.
  const first = useCitationBinding(refs[0].n);
  const active = useAnyCitationActive(refs.map((ref) => ref.n));
  return (
    <div aria-label={`Source: ${document}`} className="ub-source" data-active={active ? "true" : undefined} role="group">
      <button className="ub-source-name ub-ring" onClick={first.onClick} type="button">
        <FileTextIcon className="size-[13px] shrink-0 text-muted-foreground" />
        <span className="truncate">{document}</span>
      </button>
      <span aria-hidden="true" className="ub-source-rule" />
      {refs.map((ref) => (
        <MiniCitation key={ref.n} source={ref} />
      ))}
    </div>
  );
}

/**
 * The answer's sources: one compact pill per cited document with a button per citation in it, then "Evidence" with
 * how many passages the search read, which opens the evidence panel.
 */
export function SourcesRow({
  sources,
  evidence,
}: {
  sources: SourceRefView[];
  evidence?: { count: number; open: boolean; onToggle: () => void };
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {groupSources(sources).map((group) => {
        const Pill = group.refs[0].hidden ? HiddenPill : SourcePill;
        return <Pill document={group.document} key={group.key} refs={group.refs} />;
      })}
      {evidence ? (
        <button
          aria-label={`Evidence, ${evidence.count} ${evidence.count === 1 ? "passage" : "passages"}`}
          aria-pressed={evidence.open}
          className="ub-source-evidence ub-ring"
          onClick={evidence.onToggle}
          type="button"
        >
          Evidence{" "}
          <span aria-hidden="true" className="font-mono text-[10.5px] text-muted-foreground">
            {evidence.count}
          </span>
        </button>
      ) : null}
    </div>
  );
}
