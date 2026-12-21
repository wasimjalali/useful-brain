"use client";

import { CheckIcon, FileTextIcon, SearchIcon } from "@/components/icons";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { FilterChips } from "@/ui/filter-chip";
import { SearchField } from "@/ui/field";
import { Skeleton } from "@/ui/skeleton";
import {
  HIDDEN_UNDER_42REM,
  PlainTableCell,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderRow,
  TableRow,
} from "@/ui/table";
import { TextTip } from "@/ui/tip";
import type { LibraryChipView, LibraryRowView } from "@/lib/contracts/library-view";

// Proportional, so a title keeps its room when the reader beside the page narrows it. Narrower still (the reader
// docked beside the list on a laptop), Who can read leaves and the title takes its place; the reader shows it.
const COLUMNS = "minmax(0,1.5fr) minmax(0,1fr) 96px";
const COMPACT_COLUMNS = { under64rem: "minmax(0,2fr) minmax(0,1fr) 96px", under42rem: "minmax(0,1fr) 96px" };
const SKELETON_WIDTHS = [220, 300, 180, 260, 340, 200, 240, 160, 310, 230, 190, 270];

export function LibraryBody({
  rows,
  chips,
  department,
  query,
  loading,
  onQueryChange,
  onDepartmentChange,
  onOpen,
  openId,
  onRequest,
  requested = false,
  requestError = false,
}: {
  rows: LibraryRowView[];
  chips: LibraryChipView[];
  department: string;
  query: string;
  loading: boolean;
  onQueryChange: (value: string) => void;
  onDepartmentChange: (department: string) => void;
  /** Opens the document in the reader beside the list. */
  onOpen: (documentId: string) => void;
  /** The document open in the reader, if any. */
  openId: string | null;
  /** Omit when no backend can take a free-text request. */
  onRequest?: (query: string) => void;
  /** The current query was already requested. */
  requested?: boolean;
  /** The last request failed. */
  requestError?: boolean;
}) {
  const empty = !loading && rows.length === 0;
  const hasQuery = query.trim() !== "";
  return (
    <div className="flex flex-col gap-4 px-12 pb-8 pt-5">
      <SearchField
        label="Search titles and sections"
        onChange={onQueryChange}
        placeholder="Search titles and sections"
        value={query}
        width={340}
      />
      <FilterChips
        gap={2}
        label="Filter by department"
        onChange={onDepartmentChange}
        options={chips
          .filter((chip) => chip.count > 0 || chip.label === department)
          .map((chip) => ({ value: chip.label, label: chip.label, count: chip.count }))}
        value={department}
      />
      {empty ? (
        <EmptyState
          description={hasQuery ? "It may not exist yet, or it may be restricted to another team." : undefined}
          icon={hasQuery ? <SearchIcon /> : <FileTextIcon />}
          title={hasQuery ? `Nothing you can read matches “${query}”` : "No documents you can read yet"}
        >
          {hasQuery ? (
            <>
              {onRequest && requested ? (
                <span
                  aria-disabled="true"
                  className="inline-flex h-[34px] items-center gap-[7px] rounded-lg bg-fill pl-3 pr-3.5 text-[13px] font-medium text-foreground-3"
                >
                  <CheckIcon aria-hidden className="text-success" height={15} strokeWidth={2} width={15} />
                  Requested
                </span>
              ) : onRequest ? (
                <Button onClick={() => onRequest(query)} variant="secondary">
                  Request this document
                </Button>
              ) : null}
              <Button
                onClick={() => {
                  onQueryChange("");
                  onDepartmentChange("All");
                }}
                variant="ghost"
              >
                Clear search
              </Button>
              {requestError ? (
                <p className="basis-full text-[12px] text-destructive" role="alert">
                  Couldn&apos;t send the request. Try again.
                </p>
              ) : null}
            </>
          ) : null}
        </EmptyState>
      ) : (
        // Pulled out by the rows' own padding, so their text starts on the page's left edge and only the hover fill
        // reaches past it.
        <Table className="-mx-3 w-[calc(100%+1.5rem)]" columns={COLUMNS} compactColumns={COMPACT_COLUMNS} label="Documents">
          <TableHeaderRow className="mx-3 px-0">
            <TableHead>Document</TableHead>
            <TableHead className={HIDDEN_UNDER_42REM}>Who can read</TableHead>
            <TableHead>
              <span className="block text-right">Effective</span>
            </TableHead>
          </TableHeaderRow>
          {loading ? (
            <TableBody aria-busy="true">
              {SKELETON_WIDTHS.map((width, index) => (
                <TableRow data-skeleton-row key={index}>
                  <PlainTableCell colSpan={3}>
                    {index === 0 ? <span className="sr-only">Loading documents</span> : null}
                    <Skeleton height={10} width={width} />
                  </PlainTableCell>
                </TableRow>
              ))}
            </TableBody>
          ) : (
            <TableBody>
              {rows.map((row) => {
                const open = row.id === openId;
                return (
                  // The title's button covers the whole row, so the row is one click target that keeps the table's
                  // cells for a screen reader. The full-title hint sits on the text inside the button, raised over the
                  // row cover so the pointer reaches it: arming it remounts its child, which would drop a button's focus.
                  <TableRow className="relative" data-state={open ? "selected" : undefined} key={row.id}>
                    <PlainTableCell className="min-w-0">
                      <button
                        aria-current={open ? "true" : undefined}
                        className="ub-ring block w-full min-w-0 rounded-sm text-left text-[13.5px] leading-5 font-medium text-foreground after:absolute after:inset-0 after:rounded-lg after:content-['']"
                        onClick={() => onOpen(row.id)}
                        type="button"
                      >
                        <TextTip text={row.title}>
                          <span className="relative z-[1] block max-w-fit truncate">{row.title}</span>
                        </TextTip>
                      </button>
                    </PlainTableCell>
                    <TableCell className={`text-[12.5px] text-foreground-3 ${HIDDEN_UNDER_42REM}`}>{row.readers}</TableCell>
                    <TableCell className="text-right text-[12.5px] text-foreground-3 tabular-nums">{row.effective}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          )}
        </Table>
      )}
    </div>
  );
}
