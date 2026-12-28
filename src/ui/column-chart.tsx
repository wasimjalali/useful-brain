"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export type ChartColumn = {
  id: string;
  /** The column's height, 0 to 100: a share of the whole track. Null when there's nothing to draw (a day with no data). */
  percent: number | null;
  /** The value in words ("8 of 10 passed"): the hint's first line and the column's spoken text. */
  value: string;
  /** What the column is (a date, a run's name). */
  name: ReactNode;
  /** The value printed above the column, for a chart with `labels`. */
  short?: string;
  /** The column the page is about: drawn in ink, the rest in grey. */
  current?: boolean;
  /** Makes the column a link. */
  href?: string;
};

/** More columns than this sit closer together, so a month still reads as columns. */
const MANY = 14;

const FILL = "absolute inset-x-0 bottom-0 transition-colors duration-(--app-dur-tone)";

/**
 * A small column chart of shares over time. Every column stands on zero in a track that is the whole (100%), so its
 * height is true without an axis. Hovering a column (or focusing it, when it's a link) opens its value and name, and
 * the chart is a list that reads the same words, so nothing is only in the picture. `labels` prints each column's
 * value and name around it, for up to about 8 columns; without it only the first and last names show, each lined up
 * with its own column, and the chart is as wide as it needs to be. `fill` stretches the columns over the space they're
 * given instead, closer together when there are many, on a baseline. `track` off is for a count, which has no whole to be a share of:
 * the caller scales it to its own largest value and the columns stand on a baseline.
 */
export function ColumnChart({
  label,
  columns,
  labels = false,
  fill = false,
  track = true,
  className,
}: {
  label: string;
  columns: ChartColumn[];
  labels?: boolean;
  fill?: boolean;
  track?: boolean;
  /** Sets the track's height through `--column-height`; 64px without it. */
  className?: string;
}) {
  const first = columns[0];
  const last = columns[columns.length - 1];
  if (!first || !last) return null;
  return (
    <TooltipProvider delayDuration={100} skipDelayDuration={0}>
      <div className={cn("flex min-w-0 flex-col gap-1.5 [--column-height:--spacing(16)]", className)}>
        <ul
          aria-label={label}
          className={cn(
            "m-0 flex list-none justify-between p-0",
            columns.length > MANY ? "gap-0.5" : "gap-1.5",
            (fill || !track) && "border-b border-border",
          )}
          role="list"
        >
          {columns.map((column) => (
            <li className={cn("flex min-w-0 flex-col items-center gap-1.5", labels || fill ? "flex-1" : "w-6")} key={column.id}>
              {labels ? (
                <span aria-hidden="true" className="font-mono text-2xs leading-4 text-foreground-3">
                  {column.short ?? column.value}
                </span>
              ) : null}
              <Column column={column} fill={fill} track={track} />
              {labels ? (
                <span aria-hidden="true" className="line-clamp-2 h-8 max-w-full text-center text-2xs leading-4 text-muted-foreground">
                  {column.name}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
        {!labels && columns.length > 1 ? (
          <div aria-hidden="true" className="flex justify-between gap-3 text-2xs leading-4 whitespace-nowrap text-muted-foreground">
            <span>{first.name}</span>
            <span>{last.name}</span>
          </div>
        ) : null}
      </div>
    </TooltipProvider>
  );
}

function Column({ column, fill, track }: { column: ChartColumn; fill: boolean; track: boolean }) {
  const { percent, value, name, current = false, href } = column;
  const height = Math.min(100, Math.max(0, percent ?? 0));
  // The whole track is the target, so a short column is as easy to reach as a tall one.
  const bar = (
    <span
      className={cn(
        "relative block h-(--column-height) w-full overflow-hidden",
        track && (fill ? "rounded-t-xs" : "rounded-sm"),
        !fill && "max-w-6",
        track && percent !== null && "bg-fill",
      )}
    >
      <span
        className={cn(FILL, !track && "rounded-t-xs", current ? "bg-foreground" : "bg-faint group-hover/column:bg-foreground-3 group-active/column:bg-foreground")}
        data-current={current || undefined}
        data-slot="column-fill"
        style={{ height: `${height}%` }}
      />
    </span>
  );
  const text = (
    <span className="sr-only">
      {value}, {name}
    </span>
  );
  const target = "group/column flex w-full justify-center rounded-sm";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {href ? (
          <Link aria-current={current ? "true" : undefined} className={cn("ub-ring", target)} href={href} scroll={false}>
            {bar}
            {text}
          </Link>
        ) : (
          <span className={target}>
            {bar}
            {text}
          </span>
        )}
      </TooltipTrigger>
      <TooltipContent className="flex flex-col gap-0.5 px-2.5 py-1.5">
        <span className="font-semibold">{value}</span>
        <span className="font-normal opacity-80">{name}</span>
      </TooltipContent>
    </Tooltip>
  );
}
