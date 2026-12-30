import { IconSprite, SpriteIcon, SquarePenIcon, TrashIcon } from "@/components/icons";
import { DriveLink } from "@/components/drive-link";
import { IconButton } from "@/ui/button";
import { StatusPill } from "@/ui/status";
import {
  HIDDEN_UNDER_42REM,
  HIDDEN_UNDER_64REM,
  PlainTableCell,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderRow,
  TableRow,
  TableRowActions,
} from "@/ui/table";
import type { SourceRowView, SourceStatus } from "@/lib/contracts/admin-manage-view";
import { REVIEW_OVERDUE_LABEL } from "@/lib/document-dates";
import { TextTip, Tip } from "@/ui/tip";

const COLUMNS = "minmax(0,1fr) 112px 200px 64px 104px 76px";
// Beside the docked reader the table narrows: Department, Chunks and Updated leave first, then Who can read, so the
// titles, with any status beside them, and the actions keep their room.
const COMPACT_COLUMNS = {
  under64rem: "minmax(0,1fr) 200px 76px",
  under42rem: "minmax(0,1fr) 76px",
};

// Every changeable row repeats these glyphs, so the table draws each once (see IconSprite).
const ICONS = { "sources-icon-readers": SquarePenIcon, "sources-icon-delete": TrashIcon };

/** What a row says beside its title. Active is the rule, so it says nothing. */
const STATUS_LABEL: Record<Exclude<SourceStatus, "active">, string> = {
  draft: "Draft",
  failed: "Failed",
};

function DocumentCell({ row, open, onOpen }: { row: SourceRowView; open: boolean; onOpen: () => void }) {
  const isPrivate = row.title === null;
  const title = isPrivate ? "Private document" : row.title;
  // A private document's file name would reveal its title, so it is never shown.
  const sub = isPrivate ? null : (row.errorMessage ?? row.pendingLabel ?? row.fileName);
  // The open row sits on fill-hover, where muted text falls under 4.5:1, so its file name takes foreground-3.
  const tone = row.errorMessage
    ? "font-mono text-destructive"
    : row.pendingLabel
      ? "font-medium text-warning-text"
      : open
        ? "font-mono text-foreground-3"
        : "font-mono text-muted-foreground";
  // An active document, or a draft file once it's read, opens in the reader with the admin's own rights (admin grants
  // none). The hint sits on the text inside the button: arming it remounts its child, which would drop the button's focus.
  const name =
    !isPrivate && (row.status === "active" || row.draftReady) ? (
      <button
        aria-current={open ? "true" : undefined}
        className="ub-ring block max-w-full min-w-0 rounded-sm text-left text-[13px] leading-[18px] font-medium text-foreground hover:underline"
        onClick={onOpen}
        type="button"
      >
        <TextTip text={title}>
          <span className="block truncate">{title}</span>
        </TextTip>
      </button>
    ) : (
      <TextTip text={isPrivate ? undefined : title}>
        <span className={`truncate text-[13px] leading-[18px] font-medium ${isPrivate ? "text-foreground-3" : ""}`}>
          {title}
        </span>
      </TextTip>
    );
  return (
    <PlainTableCell className="flex min-w-0 flex-col gap-0.5 py-1.5">
      {/* A live title is the cell's own child, so its button is as wide as the column. */}
      {row.status === "active" ? (
        name
      ) : (
        <span className="flex min-w-0 items-center gap-2">
          {name}
          <StatusPill tone={row.status}>{STATUS_LABEL[row.status]}</StatusPill>
        </span>
      )}
      {/* On the second line, so an overdue document's title keeps all its room beside the docked reader. */}
      {sub || row.reviewOverdue || row.originalUrl ? (
        <span className="flex min-w-0 items-center text-[11px] leading-4">
          {row.reviewOverdue ? (
            <span className="shrink-0 font-medium text-warning-text">
              {REVIEW_OVERDUE_LABEL}
              {sub ? <span className="whitespace-pre"> · </span> : null}
            </span>
          ) : null}
          {sub ? (
            <TextTip text={sub}>
              <span className={`truncate ${tone}`}>{sub}</span>
            </TextTip>
          ) : null}
          {row.title && row.originalUrl ? <DriveLink name={row.title} url={row.originalUrl} /> : null}
        </span>
      ) : null}
    </PlainTableCell>
  );
}

export type SourceRowActions = {
  busy: boolean;
  /** Opens an active document, or a draft file that's been read, in the reader beside the table. */
  onOpen: (row: SourceRowView) => void;
  /** The document open in the reader, if any. */
  openId: string | null;
  onChangeReaders: (row: SourceRowView) => void;
  onRemove: (row: SourceRowView) => void;
};

export function SourcesTable({ rows, actions }: { rows: SourceRowView[]; actions: SourceRowActions }) {
  return (
    <>
      <IconSprite icons={ICONS} />
      <Table columns={COLUMNS} compactColumns={COMPACT_COLUMNS} label="Documents">
        <TableHeaderRow>
          <TableHead>Document</TableHead>
          <TableHead className={HIDDEN_UNDER_64REM}>Department</TableHead>
          <TableHead className={HIDDEN_UNDER_42REM}>Who can read</TableHead>
          <TableHead className={HIDDEN_UNDER_64REM}>
            <span className="block text-right">Chunks</span>
          </TableHead>
          <TableHead className={HIDDEN_UNDER_64REM}>Updated</TableHead>
          <TableHead>
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableHeaderRow>
        <TableBody>
          {rows.map((row) => (
            <TableRow data-state={row.id === actions.openId ? "selected" : undefined} key={row.id} tall>
              <DocumentCell onOpen={() => actions.onOpen(row)} open={row.id === actions.openId} row={row} />
              <TableCell className={HIDDEN_UNDER_64REM}>{row.department}</TableCell>
              <TableCell className={HIDDEN_UNDER_42REM}>{row.readers}</TableCell>
              <PlainTableCell className={`text-right text-[13px] ${HIDDEN_UNDER_64REM}`}>{row.chunks ?? 0}</PlainTableCell>
              <TableCell className={HIDDEN_UNDER_64REM}>{row.updatedLabel}</TableCell>
              {row.changeableReaders ? (
                <TableRowActions>
                  <Tip text="Edit readers and dates">
                    <IconButton
                      aria-label={`Edit readers and dates of ${row.title}`}
                      disabled={actions.busy}
                      onClick={() => actions.onChangeReaders(row)}
                    >
                      <SpriteIcon className="size-4" id="sources-icon-readers" />
                    </IconButton>
                  </Tip>
                  <Tip text="Delete">
                    <IconButton
                      aria-label={`Delete ${row.title}`}
                      disabled={actions.busy}
                      onClick={() => actions.onRemove(row)}
                    >
                      <SpriteIcon className="size-4" id="sources-icon-delete" />
                    </IconButton>
                  </Tip>
                </TableRowActions>
              ) : (
                <PlainTableCell />
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}
