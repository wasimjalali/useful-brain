import type { ComponentProps, CSSProperties, ReactNode } from "react";

import {
  Table as BaseTable,
  TableBody as BaseTableBody,
  TableCell as BaseTableCell,
  TableHead as BaseTableHead,
  TableHeader as BaseTableHeader,
  TableRow as BaseTableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

import { TextTip, TipProvider } from "./tip";

// The base table parts with the app look. Each row is a CSS grid on the table's shared `columns` template (the
// --table-cols variable), so every column lines up the same as the grid rows did before, to the pixel. The table and
// its row groups are plain blocks. Every part states its table role outright: Safari drops the native table semantics
// of a table whose parts aren't laid out as a table, and VoiceOver then reads a flat list. Text keeps the size it
// inherits, not the base's.

/**
 * `columns` is a CSS grid-template-columns value shared by the header and every row. Rows wider than the table spill
 * past it, as the grid rows always did; `scroll` keeps them inside the base's sideways scroller instead.
 */
export function Table({
  columns,
  label,
  scroll = false,
  className,
  children,
}: {
  columns: string;
  label: string;
  scroll?: boolean;
  className?: string;
  children: ReactNode;
}) {
  // One tooltip provider for every hint in the table, not one per cell.
  return (
    <TipProvider>
      <div className={scroll ? "contents" : "contents *:data-[slot=table-container]:overflow-visible"}>
        <BaseTable
          aria-label={label}
          role="table"
          className={cn("block text-[length:inherit]", className)}
          style={{ "--table-cols": columns } as CSSProperties}
        >
          {children}
        </BaseTable>
      </div>
    </TipProvider>
  );
}

export function TableHeaderRow({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <BaseTableHeader className="block" role="rowgroup">
      <BaseTableRow
        role="row"
        className={cn(
          "grid h-8 items-center gap-x-4 border-b border-border px-3 text-xs font-medium text-muted-foreground [grid-template-columns:var(--table-cols)] hover:bg-transparent",
          className,
        )}
      >
        {children}
      </BaseTableRow>
    </BaseTableHeader>
  );
}

export function TableHead({ children }: { children?: ReactNode }) {
  return (
    <BaseTableHead
      className="h-auto px-0 text-[length:inherit] font-medium whitespace-normal text-inherit"
      role="columnheader"
    >
      {children}
    </BaseTableHead>
  );
}

export function TableBody(props: ComponentProps<typeof BaseTableBody>) {
  return <BaseTableBody role="rowgroup" {...props} className={cn("block", props.className)} />;
}

/** A hovered row, or one whose expand button is open, takes the soft fill. */
export function TableRow({ tall = false, className, ...rest }: ComponentProps<"tr"> & { tall?: boolean }) {
  return (
    <BaseTableRow
      className={cn(
        "group/row grid min-h-11.5 items-center gap-x-4 rounded-lg border-0 px-3 duration-(--app-dur-tone) ease-out [grid-template-columns:var(--table-cols)]",
        tall && "min-h-14",
        className,
      )}
      role="row"
      {...rest}
    />
  );
}

/** A one-line cell that truncates. Plain text gets a hover hint with the full text; `title` sets one for anything. */
export function TableCell({
  children,
  title,
  className,
  ...rest
}: ComponentProps<"td"> & { title?: string }) {
  return (
    <TextTip text={title ?? (typeof children === "string" ? children : undefined)}>
      <BaseTableCell className={cn("min-w-0 truncate p-0 text-[13px] leading-5", className)} role="cell" {...rest}>
        {children}
      </BaseTableCell>
    </TextTip>
  );
}

/** A cell with its own layout and no hint. */
export function PlainTableCell({ className, ...rest }: ComponentProps<"td">) {
  return <BaseTableCell className={cn("p-0", className)} role="cell" {...rest} />;
}

/** Hidden until the row is hovered or anything inside it has focus. */
export function TableRowActions({ children }: { children: ReactNode }) {
  return (
    <BaseTableCell
      className="flex items-center justify-end gap-1 p-0 opacity-0 transition-opacity duration-(--app-dur-tone) ease-out group-hover/row:opacity-100 group-focus-within/row:opacity-100 has-[[aria-expanded=true]]:opacity-100"
      data-row-actions=""
      role="cell"
    >
      {children}
    </BaseTableCell>
  );
}
