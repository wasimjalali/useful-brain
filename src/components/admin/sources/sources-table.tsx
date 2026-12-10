import { StatusPill } from "@/ui/status";
import {
  PlainTableCell,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderRow,
  TableRow,
} from "@/ui/table";
import type { SourceRowView, SourceStatus } from "@/lib/contracts/admin-manage-view";
import { Tip } from "@/ui/tip";

const COLUMNS = "minmax(0,1fr) 112px 200px 64px 104px 84px";

const STATUS_LABEL: Record<SourceStatus, string> = {
  active: "Active",
  draft: "Draft",
  failed: "Failed",
};

function DocumentCell({ row }: { row: SourceRowView }) {
  const isPrivate = row.title === null;
  const title = isPrivate ? "Private document" : row.title;
  // A private document's file name would reveal its title, so it is never shown.
  const sub = isPrivate ? null : row.errorMessage ?? row.fileName;
  return (
    <PlainTableCell className="flex min-w-0 flex-col gap-0.5 py-1.5">
      <Tip text={isPrivate ? undefined : title}>
        <span className={`truncate text-[13px] leading-[18px] font-medium ${isPrivate ? "text-foreground-3" : ""}`}>
          {title}
        </span>
      </Tip>
      {sub ? (
        <Tip text={sub}>
          <span
            className={`truncate font-mono text-[11px] leading-4 ${row.errorMessage ? "text-destructive" : "text-muted-foreground"}`}
          >
            {sub}
          </span>
        </Tip>
      ) : null}
    </PlainTableCell>
  );
}

export function SourcesTable({ rows }: { rows: SourceRowView[] }) {
  return (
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
      </TableHeaderRow>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.id} tall>
            <DocumentCell row={row} />
            <TableCell>{row.department}</TableCell>
            <TableCell>{row.readers}</TableCell>
            <PlainTableCell className="text-right text-[13px]">{row.chunks ?? 0}</PlainTableCell>
            <TableCell>{row.updatedLabel}</TableCell>
            <PlainTableCell>
              <StatusPill tone={row.status}>{STATUS_LABEL[row.status]}</StatusPill>
            </PlainTableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
