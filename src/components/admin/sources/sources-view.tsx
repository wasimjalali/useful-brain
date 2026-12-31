"use client";

import type { ReactNode } from "react";

import { FileTextIcon, RefreshCwIcon, UploadIcon } from "@/components/icons";
import { Button } from "@/ui/button";
import { SearchField } from "@/ui/field";
import { EmptyState } from "@/ui/empty-state";
import { FilterChips } from "@/ui/filter-chip";
import { PageHeader } from "@/ui/page-header";
import type {
  ActiveGenerationView,
  DraftGenerationView,
  HistoryEntryView,
  PastGenerationView,
  SourceCounts,
  SourceFilter,
  SourceRowView,
} from "@/lib/contracts/admin-manage-view";

import { GenerationCard } from "./generation-card";
import { SourcesHistory } from "./sources-history";
import { SourcesTable } from "./sources-table";

const FILTERS: Array<{ value: SourceFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "draft", label: "Draft" },
  { value: "failed", label: "Failed" },
];

/** Only the statuses some document has, besides All and the one picked. */
function filtersFor(counts: SourceCounts, picked: SourceFilter) {
  return FILTERS.filter(({ value }) => value === "all" || value === picked || counts[value] > 0).map((item) => ({
    ...item,
    count: counts[item.value],
  }));
}

function emptyTitle(filter: SourceFilter, query: string): string {
  if (query.trim()) return `No documents match "${query.trim()}"`;
  return filter === "all" ? "No documents yet" : `No ${filter} documents`;
}

export function SourcesView({
  active,
  draft,
  draftCheck,
  rows,
  counts,
  filter,
  query,
  pastGenerations,
  draftHistory,
  syncHistory,
  notice,
  busy = false,
  onFilterChange,
  onQueryChange,
  onReindex,
  onUpload,
  onPromote,
  onDiscard,
  onRerunChecks,
  onChangeReaders,
  onRemove,
  onRollback,
  onOpen,
  openId,
}: {
  active: ActiveGenerationView;
  draft: DraftGenerationView | null;
  /** What comparing a ready draft's new documents with the rest found. */
  draftCheck?: ReactNode;
  /** Rows already filtered by status and query. */
  rows: SourceRowView[];
  counts: SourceCounts;
  filter: SourceFilter;
  query: string;
  pastGenerations: PastGenerationView[];
  draftHistory: HistoryEntryView[];
  syncHistory: HistoryEntryView[];
  /** A failed load or a refused change, shown under the title. */
  notice?: ReactNode;
  busy?: boolean;
  onFilterChange: (filter: SourceFilter) => void;
  onQueryChange: (query: string) => void;
  onReindex: () => void;
  onUpload: () => void;
  onPromote: () => void;
  onDiscard: () => void;
  onRerunChecks: () => void;
  onChangeReaders: (row: SourceRowView) => void;
  onRemove: (row: SourceRowView) => void;
  onRollback: (generation: PastGenerationView) => void;
  onOpen: (row: SourceRowView) => void;
  openId: string | null;
}) {
  const filters = filtersFor(counts, filter);
  return (
    <div className="flex flex-col">
      <PageHeader
        actions={
          <>
            {active.documents > 0 ? (
              <Button icon={<RefreshCwIcon className="size-[15px]" />} onClick={onReindex} variant="secondary">
                Re-index
              </Button>
            ) : null}
            <Button icon={<UploadIcon className="size-[15px]" />} onClick={onUpload} variant="primary">
              Upload documents
            </Button>
          </>
        }
        title="Sources"
      />
      {notice ? <div className="px-12 pt-6">{notice}</div> : null}
      <div className="mx-12 mt-6">
        <GenerationCard
          active={active}
          busy={busy}
          draft={draft}
          draftCheck={draftCheck}
          pastGenerations={pastGenerations}
          onRollback={onRollback}
          onDiscard={onDiscard}
          onPromote={onPromote}
          onRerunChecks={onRerunChecks}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3 px-12 pt-7">
        <SearchField
          label="Search documents and file names"
          onChange={onQueryChange}
          placeholder="Search documents and file names"
          value={query}
          width={300}
        />
        {/* With every document live there's nothing to tell apart. */}
        {counts.draft + counts.failed > 0 || filter !== "all" ? (
          <FilterChips label="Filter by status" onChange={onFilterChange} options={filters} value={filter} />
        ) : null}
      </div>
      <div className="px-9 pt-3.5 pb-6">
        {rows.length > 0 ? (
          <SourcesTable actions={{ busy, onChangeReaders, onRemove, onOpen, openId }} rows={rows} />
        ) : (
          <EmptyState icon={<FileTextIcon />} live title={emptyTitle(filter, query)}>
            {counts.all > 0 ? (
              <Button
                onClick={() => {
                  onQueryChange("");
                  onFilterChange("all");
                }}
                size={32}
                variant="secondary"
              >
                Show all documents
              </Button>
            ) : null}
          </EmptyState>
        )}
      </div>
      <div className="px-12 pt-4 pb-12">
        <SourcesHistory drafts={draftHistory} syncs={syncHistory} />
      </div>
    </div>
  );
}
