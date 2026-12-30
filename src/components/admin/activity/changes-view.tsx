"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";

import { loadChangesAction } from "@/app/admin-insights-actions";
import {
  ALL_CHANGES,
  CHANGE_KIND_LABEL,
  changesHref,
  parseChangeFilters,
  type ChangeFilters,
  type ChangesPage,
} from "@/app/(app)/admin/activity/changes";
import { ActivityIcon } from "@/components/icons";
import { replaceFilters, useAddressWrite, useShell } from "@/components/shell/shell-context";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ChangePerson } from "@/lib/contracts/admin-changes";
import { rejectedAction } from "@/lib/rag/app-errors";
import { cn } from "@/lib/utils";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { FilterChips } from "@/ui/filter-chip";
import { InlineAlert } from "@/ui/inline-alert";

import { ChangesTable } from "./changes-table";
import { withNewer } from "./with-newer";

const KINDS = (Object.keys(CHANGE_KIND_LABEL) as ChangeFilters["kind"][]).map((value) => ({ value, label: CHANGE_KIND_LABEL[value] }));

const same = (a: ChangeFilters, b: ChangeFilters) => a.kind === b.kind && a.person === b.person;

/** A call that never reached the server (offline, a deploy) fails like any other load, not on the error page. */
function load(filters: ChangeFilters, cursor: string | null) {
  return loadChangesAction({ ...filters, cursor }).catch((error: unknown) => rejectedAction("changes_load", error));
}

// Radix keeps "" for nothing picked, and no principal id has a space.
const ANYONE = "any one";

function PersonFilter({
  people,
  value,
  onChange,
}: {
  people: ChangePerson[];
  value: string | null;
  onChange: (person: string | null) => void;
}) {
  // A link can name someone who isn't in the log.
  const known = value === null || people.some((person) => person.id === value);
  return (
    <Select onValueChange={(next) => onChange(next === ANYONE ? null : next)} value={known ? (value ?? ANYONE) : ""}>
      <SelectTrigger aria-label="Filter by person" className="max-w-60 text-sm" size="sm">
        <SelectValue placeholder="Not in the log" />
      </SelectTrigger>
      <SelectContent align="end">
        <SelectItem value={ANYONE}>Anyone</SelectItem>
        {people.map((person) => (
          <SelectItem key={person.id} value={person.id}>
            {person.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Every admin change as a sentence, newest first. It follows the same rules as ActivityView for picks and refreshes. */
export function ChangesView({ initial, initialFilters }: { initial: ChangesPage | null; initialFilters: ChangeFilters }) {
  const router = useRouter();
  const { switching } = useShell();
  const writeAddress = useAddressWrite(switching);
  const params = useSearchParams();
  const url = parseChangeFilters({ kind: params.get("kind"), person: params.get("person") });
  const [page, setPage] = useState(initial);
  /** The filters the rows on screen belong to. */
  const [shown, setShown] = useState(initialFilters);
  /** For a write that runs late: by then another page may have put other rows up. */
  const shownNow = useRef(shown);
  useLayoutEffect(() => {
    shownNow.current = shown;
  }, [shown]);
  /** The filters just picked, while their rows load: the pick shows at once. */
  const [picked, setPicked] = useState<ChangeFilters | null>(null);
  /** The filters that couldn't load, for Retry. The rows on screen stay. */
  const [failed, setFailed] = useState<ChangeFilters | null>(initial === null ? initialFilters : null);
  const [moreFailed, setMoreFailed] = useState(false);
  const [pending, startTransition] = useTransition();
  const [seenInitial, setSeenInitial] = useState(initial);
  if (initial !== seenInitial) {
    setSeenInitial(initial);
    // A page read for filters the URL has left, or while a pick is loading, isn't the list on screen.
    if (same(url, initialFilters) && !picked) {
      if (initial) {
        setPage(same(shown, initialFilters) ? withNewer(page, initial) : initial);
        setShown(initialFilters);
        setFailed(null);
        if (!same(shown, initialFilters)) setMoreFailed(false);
      } else if (!same(shown, initialFilters)) {
        setFailed(initialFilters);
      }
    }
  }
  // Next's kept copy of this page is from before a pick changed the URL, so going Back can paint other filters' rows.
  const [staleCopy] = useState(!same(url, initialFilters));
  useEffect(() => {
    if (staleCopy) router.refresh();
  }, [router, staleCopy]);
  /** Counts filter picks, so rows that arrive after a newer pick are dropped instead of shown under it. */
  const picks = useRef(0);

  function pick(next: ChangeFilters) {
    setPicked(next);
    picks.current += 1;
    const mine = picks.current;
    startTransition(async () => {
      const result = await load(next, null);
      if (mine !== picks.current) return;
      setPicked(null);
      if (!result.ok) {
        setFailed(next);
        return;
      }
      setFailed(null);
      setMoreFailed(false);
      setShown(next);
      setPage(result.data);
      // A reload or a copied link keeps the filters, without loading the page again now. Not over a page on its way.
      writeAddress((late) => replaceFilters(changesHref(next), late && !same(shownNow.current, next)));
    });
  }

  function loadMore(cursor: string) {
    const mine = picks.current;
    startTransition(async () => {
      const result = await load(shown, cursor);
      if (mine !== picks.current) return;
      setMoreFailed(!result.ok);
      if (result.ok) {
        // A refresh may have started the list over meanwhile: these rows then don't follow what's on screen.
        setPage((prev) =>
          prev?.nextCursor === cursor ? { ...result.data, rows: [...prev.rows, ...result.data.rows] } : prev,
        );
      }
    });
  }

  const error = failed ? (
    <InlineAlert action={{ label: picked ? "Retrying" : "Retry", onClick: () => pick(failed) }}>
      {"Couldn't load admin changes. Try again."}
    </InlineAlert>
  ) : null;
  if (!page) return error;

  if (page.rows.length === 0 && same(shown, ALL_CHANGES) && !picked) {
    return (
      <>
        {error}
        <EmptyState
          description="Changes to documents, people and settings show up here."
          icon={<ActivityIcon />}
          title="No admin changes yet"
        />
      </>
    );
  }
  const filters = picked ?? shown;
  const { nextCursor } = page;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1.5">
        <FilterChips
          label="Filter by kind"
          onChange={(kind) => pick({ ...filters, kind })}
          options={KINDS}
          value={filters.kind}
        />
        <PersonFilter onChange={(person) => pick({ ...filters, person })} people={page.people} value={filters.person} />
      </div>
      {error}
      <div
        aria-busy={picked !== null}
        className={cn("-mx-3 transition-opacity duration-(--app-dur-tone)", picked && "opacity-50")}
      >
        {page.rows.length === 0 ? (
          <EmptyState icon={<ActivityIcon />} title="No changes match these filters">
            <Button onClick={() => pick(ALL_CHANGES)} size={32} variant="secondary">
              Show all changes
            </Button>
          </EmptyState>
        ) : (
          <ChangesTable rows={page.rows} />
        )}
        {nextCursor ? (
          <div className="flex flex-col items-center gap-2 pt-4">
            {moreFailed ? (
              <p className="m-0 text-sm text-destructive" role="alert">
                Couldn&apos;t load more changes. Try again.
              </p>
            ) : null}
            <Button disabled={pending} onClick={() => loadMore(nextCursor)} variant="secondary">
              Load more
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
