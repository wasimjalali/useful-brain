import { IconSprite, SpriteIcon, SquarePenIcon, TrashIcon } from "@/components/icons";
import { IconButton } from "@/ui/button";
import { StatusPill } from "@/ui/status";
import {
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
import { TextTip, Tip } from "@/ui/tip";

const COLUMNS = "minmax(0,1fr) 112px 200px 64px 104px 84px 76px";

// Every changeable row repeats these glyphs, so the table draws each once (see IconSprite).
const ICONS = { "sources-icon-readers": SquarePenIcon, "sources-icon-delete": TrashIcon };

const STATUS_LABEL: Record<SourceStatus, string> = {
  active: "Active",
  draft: "Draft",
  failed: "Failed",
};

function DocumentCell({ row, open, onOpen }: { row: SourceRowView; open: boolean; onOpen: () => void }) {
  const isPrivate = row.title === null;
  const title = isPrivate ? "Private document" : row.title;
  // A private document's file name would reveal its title, so it is never shown.
  const sub = isPrivate ? null : (row.errorMessage ?? row.pendingLabel ?? row.fileName);
  const tone = row.errorMessage
    ? "font-mono text-destructive"
    : row.pendingLabel
      ? "font-medium text-warning-text"
      : "font-mono text-muted-foreground";
  return (
    <PlainTableCell className="flex min-w-0 flex-col gap-0.5 py-1.5">
      <TextTip text={isPrivate ? undefined : title}>
        {/* An active document opens in the reader, read with the admin's own rights (admin grants none). */}
        {!isPrivate && row.status === "active" ? (
          <button
            aria-current={open ? "true" : undefined}
            className="ub-ring block max-w-full truncate rounded-sm text-left text-[13px] leading-[18px] font-medium text-foreground hover:underline"
            onClick={onOpen}
            type="button"
          >
            {title}
          </button>
        ) : (
          <span className={`truncate text-[13px] leading-[18px] font-medium ${isPrivate ? "text-foreground-3" : ""}`}>
            {title}
          </span>
        )}
      </TextTip>
      {sub ? (
        <TextTip text={sub}>
          <span className={`truncate text-[11px] leading-4 ${tone}`}>
            {sub}
          </span>
        </TextTip>
      ) : null}
    </PlainTableCell>
  );
}

export type SourceRowActions = {
  busy: boolean;
  /** Opens an active document in the reader beside the table. */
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
      <Table columns={COLUMNS} label="Documents">
        <TableHeaderRow>
          <TableHead>Document</TableHead>
          <TableHead>Department</TableHead>
          <TableHead>Who can read</TableHead>
          <TableHead>
            <span className="block text-right">Chunks</span>
          </TableHead>
          <TableHead>Updated</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableHeaderRow>
        <TableBody>
          {rows.map((row) => (
            <TableRow data-state={row.id === actions.openId ? "selected" : undefined} key={row.id} tall>
              <DocumentCell onOpen={() => actions.onOpen(row)} open={row.id === actions.openId} row={row} />
              <TableCell>{row.department}</TableCell>
              <TableCell>{row.readers}</TableCell>
              <PlainTableCell className="text-right text-[13px]">{row.chunks ?? 0}</PlainTableCell>
              <TableCell>{row.updatedLabel}</TableCell>
              <PlainTableCell>
                <StatusPill tone={row.status}>{STATUS_LABEL[row.status]}</StatusPill>
              </PlainTableCell>
              {row.changeableReaders ? (
                <TableRowActions>
                  <Tip text="Change readers">
                    <IconButton
                      aria-label={`Change readers of ${row.title}`}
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
