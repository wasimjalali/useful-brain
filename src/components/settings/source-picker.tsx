"use client";

import { useId, useRef } from "react";

import { ProblemAlert } from "@/components/auth/problem-alert";
import { SESSION_ENDED } from "@/components/auth/sign-in-again";
import { Button } from "@/ui/button";
import { RowInput } from "@/ui/field";
import { Skeleton } from "@/ui/skeleton";

export type SourceOption = {
  /** What's sent when it's picked. */
  value: string;
  title: string;
  /** Tells it apart, such as who shared it. */
  note?: string;
};

/** What the token or the address can open, as far as it's known. */
export type SourceListing =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; options: SourceOption[]; more: boolean }
  | { status: "failed"; message: string; retry: boolean };

/**
 * One repository or folder from those that can be synced. The field narrows the list, and takes a link to one that
 * isn't on it. GitHub and Google Drive connect with it alike.
 */
export function SourcePicker({
  label,
  placeholder,
  query,
  onQuery,
  queryError,
  queryNote,
  onRetryQuery,
  listing,
  shown,
  value,
  onPick,
  emptyNote,
  onRetry,
}: {
  label: string;
  placeholder: string;
  query: string;
  onQuery: (query: string) => void;
  queryError?: string;
  /** What the field is doing, such as reading a pasted link. */
  queryNote?: string;
  /** Reads what's in the field again, when that can help. */
  onRetryQuery?: () => void;
  listing: SourceListing;
  /** The options to show for this query. */
  shown: SourceOption[];
  value: string | null;
  onPick: (option: SourceOption) => void;
  emptyNote: string;
  onRetry: () => void;
}) {
  const name = useId();
  const field = useRef<HTMLDivElement>(null);
  const signedOut = queryError === SESSION_ENDED;
  const loading = listing.status === "loading" && shown.length === 0;
  const note =
    queryNote ??
    (shown.length > 0 || listing.status !== "ready"
      ? listing.status === "ready" && listing.more && query.trim() === ""
        ? "The list is cut short. Paste a link for one that isn't here."
        : null
      : query.trim() === ""
        ? emptyNote
        : "No match. Paste its link instead.");
  return (
    <div className="flex flex-col gap-2" ref={field}>
      <RowInput
        autoComplete="off"
        error={signedOut ? undefined : queryError}
        label={label}
        onChange={(event) => onQuery(event.target.value)}
        placeholder={placeholder}
        spellCheck={false}
        value={query}
      />
      {signedOut ? <ProblemAlert>{queryError}</ProblemAlert> : onRetryQuery ? (
        <div>
          <Button
            onClick={() => {
              // The button goes while the field's text is read, so the field takes focus.
              field.current?.querySelector("input")?.focus();
              onRetryQuery();
            }}
            size={32}
          >
            Retry
          </Button>
        </div>
      ) : null}
      {listing.status === "failed" ? (
        <ProblemAlert action={listing.retry ? { label: "Retry", onClick: onRetry } : undefined}>{listing.message}</ProblemAlert>
      ) : null}
      {loading ? (
        <div aria-hidden="true" className="flex flex-col rounded-lg shadow-edge">
          {["42%", "56%"].map((width) => (
            <span className="flex h-9 items-center gap-3 px-3 not-first:border-t not-first:border-border" key={width}>
              <Skeleton height={16} radius={8} width={16} />
              <Skeleton height={10} width={width} />
            </span>
          ))}
        </div>
      ) : null}
      {shown.length > 0 ? (
        <div aria-label={`${label} list`} className="max-h-46 overflow-y-auto rounded-lg shadow-edge" role="radiogroup">
          {shown.map((option) => (
            <label
              className="relative flex min-h-9 cursor-pointer items-center gap-3 px-3 py-2 transition-colors duration-(--app-dur-tone) not-first:border-t not-first:border-border hover:bg-hover has-checked:bg-fill has-focus-visible:bg-fill"
              key={option.value}
            >
              <input
                checked={option.value === value}
                className="peer sr-only"
                name={name}
                onChange={() => onPick(option)}
                type="radio"
                value={option.value}
              />
              <span
                aria-hidden="true"
                className="grid size-4 shrink-0 place-items-center rounded-full border border-border-strong bg-card peer-checked:border-primary peer-checked:bg-primary peer-focus-visible:shadow-picked-focus *:opacity-0 peer-checked:*:opacity-100"
              >
                <span className="size-1.5 rounded-full bg-primary-foreground" />
              </span>
              <span className="min-w-0 flex-1 truncate text-[13px] leading-5">{option.title}</span>
              {option.note ? <span className="max-w-44 truncate text-xs leading-4 text-foreground-3">{option.note}</span> : null}
            </label>
          ))}
        </div>
      ) : null}
      <p className="text-xs leading-4 text-muted-foreground empty:hidden" role="status">
        {loading ? <span className="sr-only">Loading the list</span> : note}
      </p>
    </div>
  );
}

/** The options a query leaves. The picked one always stays, on top when the query would drop it. */
export function matching(options: SourceOption[], query: string, picked: SourceOption | null): SourceOption[] {
  const wanted = query.trim().toLowerCase();
  const found = options.filter((option) => `${option.title} ${option.note ?? ""}`.toLowerCase().includes(wanted));
  return picked && !found.some((option) => option.value === picked.value) ? [picked, ...found] : found;
}
