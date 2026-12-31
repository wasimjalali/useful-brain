"use client";

import { useId, useRef, type RefObject } from "react";

import { SESSION_ENDED, SIGN_IN } from "@/components/auth/sign-in-again";

import { ArrowUpIcon, CheckIcon, FileTextIcon, SearchIcon } from "@/components/icons";
import { SEARCH_SIGNED_OUT } from "@/components/search/search-client";
import { cn } from "@/lib/utils";
import { ADD_DOCUMENTS, ADMIN_ADDS } from "@/lib/empty-library";
import { Button, ButtonLink, iconButtonClass } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { FilterChips } from "@/ui/filter-chip";
import { InlineAlert } from "@/ui/inline-alert";
import { SearchField } from "@/ui/field";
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

import { nextLibrarySort, type LibrarySort } from "./library-sort";

// Proportional, so a title keeps its room when the reader beside the page narrows it. Narrower still (the reader
// docked beside the list on a laptop), Who can read leaves and the title takes its place; the reader shows it.
const COLUMNS = "minmax(0,1.5fr) minmax(0,1fr) 96px";
const COMPACT_COLUMNS = { under64rem: "minmax(0,2fr) minmax(0,1fr) 96px", under42rem: "minmax(0,1fr) 96px" };

function SortHead({
  label,
  column,
  sort,
  onSortChange,
  className,
  arrowBefore = false,
}: {
  label: string;
  column: LibrarySort["key"];
  sort: LibrarySort | null;
  onSortChange: (sort: LibrarySort) => void;
  className?: string;
  arrowBefore?: boolean;
}) {
  const active = sort?.key === column;
  // The slot keeps the label in place whether or not this column is sorted.
  const arrow = (
    <span aria-hidden="true" className="inline-flex size-3 shrink-0 items-center justify-center">
      {active ? (
        <ArrowUpIcon
          className={`size-3 transition-transform duration-(--app-dur-tone) ${sort?.direction === "desc" ? "rotate-180" : ""}`}
          height={12}
          strokeWidth={2}
          width={12}
        />
      ) : null}
    </span>
  );
  return (
    <TableHead
      aria-sort={active ? (sort?.direction === "asc" ? "ascending" : "descending") : "none"}
      className={className}
    >
      <button
        className={cn(iconButtonClass, "inline-flex h-8 items-center gap-1 rounded-sm text-muted-foreground")}
        onClick={() => onSortChange(nextLibrarySort(sort, column))}
        type="button"
      >
        {arrowBefore ? arrow : null}
        {label}
        {arrowBefore ? null : arrow}
      </button>
    </TableHead>
  );
}

export function LibraryBody({
  rows,
  chips,
  department,
  query,
  sort,
  onQueryChange,
  onDepartmentChange,
  onSortChange,
  onOpen,
  openId,
  onRequest,
  requested = false,
  requestError = false,
  openRowButtonRef,
  searching = false,
  searchError = null,
  onRetrySearch,
  isAdmin = false,
  documentsLive = false,
}: {
  rows: LibraryRowView[];
  chips: LibraryChipView[];
  department: string;
  query: string;
  /** The column the rows are in the order of; null is best match, which no header claims. */
  sort: LibrarySort | null;
  onQueryChange: (value: string) => void;
  onDepartmentChange: (department: string) => void;
  onSortChange: (sort: LibrarySort) => void;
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
  /** Filled with the open row's title button, so closing the reader can return focus to it. */
  openRowButtonRef?: RefObject<HTMLButtonElement | null>;
  /** The server is still looking inside documents. */
  searching?: boolean;
  /** Why looking inside documents failed; the title matches stay. */
  searchError?: string | null;
  onRetrySearch?: () => void;
  /** With no documents, an admin gets the way to add them and a member who does that. */
  isAdmin?: boolean;
  /** Documents are live, so an admin who reads none isn't among their readers. */
  documentsLive?: boolean;
}) {
  const whyId = useId();
  const bodyRef = useRef<HTMLDivElement>(null);
  const empty = rows.length === 0;
  const hasQuery = query.trim() !== "";
  return (
    <div
      className="flex flex-col gap-4 px-12 pb-8 pt-5 max-md:px-5 max-md:*:data-[slot=input-group]:w-full!"
      ref={bodyRef}
    >
      <SearchField
        label="Search documents"
        onChange={onQueryChange}
        placeholder="Search documents"
        value={query}
        width={340}
      />
      <FilterChips
        label="Filter by department"
        onChange={onDepartmentChange}
        options={chips
          .filter((chip) => chip.count > 0 || chip.label === department)
          .map((chip) => ({ value: chip.label, label: chip.label, count: chip.count }))}
        value={department}
      />
      {/* Always mounted, so a screen reader hears the count once the search settles. */}
      <p className="sr-only" role="status">
        {hasQuery && !searching ? `${rows.length} ${rows.length === 1 ? "document" : "documents"}` : ""}
      </p>
      {searchError ? (
        searchError === SEARCH_SIGNED_OUT ? (
          <InlineAlert action={SIGN_IN}>{SESSION_ENDED}</InlineAlert>
        ) : (
          <InlineAlert
            action={
              onRetrySearch
                ? {
                    label: "Retry",
                    // The alert and its button leave while the search runs again.
                    onClick: () => {
                      bodyRef.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
                      onRetrySearch();
                    },
                  }
                : undefined
            }
          >
            Couldn&apos;t search inside documents. Only titles and headings are matched.
          </InlineAlert>
        )
      ) : null}
      {empty && hasQuery && searching ? (
        <p className="m-0 text-[12.5px] text-foreground-3">Searching inside documents…</p>
      ) : empty && hasQuery && searchError ? null : empty ? (
        <EmptyState
          description={
            hasQuery
              ? "It may not exist yet, or it may be restricted to another team."
              : !isAdmin
                ? ADMIN_ADDS
                : documentsLive
                  ? "None of the live documents are shared with you. Change who can read them in Sources."
                  : ADD_DOCUMENTS
          }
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
          ) : isAdmin ? (
            <ButtonLink href="/admin/sources" variant="primary">
              Open Sources
            </ButtonLink>
          ) : null}
        </EmptyState>
      ) : (
        // Pulled out by the rows' own padding, so their text starts on the page's left edge and only the hover fill
        // reaches past it.
        <Table className="-mx-3 w-auto" columns={COLUMNS} compactColumns={COMPACT_COLUMNS} label="Documents">
          <TableHeaderRow>
            <SortHead column="title" label="Document" onSortChange={onSortChange} sort={sort} />
            <TableHead className={HIDDEN_UNDER_42REM}>Who can read</TableHead>
            <SortHead
              arrowBefore
              className="text-right"
              column="effective"
              label="Effective"
              onSortChange={onSortChange}
              sort={sort}
            />
          </TableHeaderRow>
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
                      aria-describedby={row.why ? `${whyId}-${row.id}` : undefined}
                      className="ub-ring block w-full min-w-0 rounded-sm text-left text-[13.5px] leading-5 font-medium text-foreground after:absolute after:inset-0 after:rounded-lg after:content-['']"
                      onClick={() => onOpen(row.id)}
                      ref={
                        open
                          ? (node) => {
                              if (node && openRowButtonRef) openRowButtonRef.current = node;
                            }
                          : undefined
                      }
                      type="button"
                    >
                      <TextTip text={row.title}>
                        <span className="relative z-[1] block max-w-fit truncate">{row.title}</span>
                      </TextTip>
                    </button>
                    {row.why ? (
                      <span className="block truncate text-xs leading-4 text-muted-foreground" id={`${whyId}-${row.id}`}>
                        {row.why}
                      </span>
                    ) : null}
                  </PlainTableCell>
                  <TableCell className={`text-[12.5px] text-foreground-3 ${HIDDEN_UNDER_42REM}`}>{row.readers}</TableCell>
                  <TableCell className="text-right text-[12.5px] text-foreground-3 tabular-nums">{row.effective}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
