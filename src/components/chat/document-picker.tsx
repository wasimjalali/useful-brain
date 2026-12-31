"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";

import { SESSION_ENDED, SIGN_IN } from "@/components/auth/sign-in-again";
import { FileTextIcon, XIcon } from "@/components/icons";
import { matchesEvery } from "@/components/search/palette-view";
import { Command, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Sheet, SheetClose, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { DocumentListError, knownDocuments, readDocuments, type ReadableDocument } from "@/lib/dictation/title-list";
import { searchTerms } from "@/lib/search/match";
import { useMediaQuery } from "@/lib/use-media-query";
import { cn } from "@/lib/utils";
import { ActiveRowName } from "@/ui/active-row-name";
import { iconButtonClass } from "@/ui/button";
import { InlineAlert } from "@/ui/inline-alert";

const NAME = "Ask about a document";
/** The most rows drawn at once. The search is over every document. */
const MOST_ROWS = 50;
/** An older list shows at once and is read again behind it. */
const FRESH_MS = 60_000;

/**
 * The list the composer's plus button opens: the documents this person can read, over the button, or as a sheet on a
 * phone. Mounted only while it's open, so the field has focus again as soon as one is picked. Not in the first load.
 */
export function DocumentPicker({
  anchor,
  field,
  onClose,
  onPick,
}: {
  anchor: RefObject<HTMLButtonElement | null>;
  /** Gets focus after a pick. Closed without one, focus goes back to the button. */
  field: RefObject<HTMLTextAreaElement | null>;
  onClose: () => void;
  onPick: (document: ReadableDocument) => void;
}) {
  const phone = useMediaQuery("(max-width: 767px)");
  const picked = useRef(false);
  const place = {
    "aria-describedby": undefined,
    // On a touch screen the keyboard would cover the list: it comes with a tap on the search field.
    onOpenAutoFocus: (event: Event) => {
      event.preventDefault();
      const content = event.currentTarget as HTMLElement;
      (window.matchMedia?.("(pointer: coarse)").matches ? content : content.querySelector("input"))?.focus();
    },
    onCloseAutoFocus: (event: Event) => {
      event.preventDefault();
      (picked.current ? field : anchor).current?.focus();
    },
  };
  const onOpenChange = (open: boolean) => {
    if (!open) onClose();
  };
  const list = (
    <Documents
      // The sheet has a title. Over the button, these words are all that says what a pick does.
      hint={phone ? "Search titles" : "Search for a document to ask about"}
      onPick={(document) => {
        picked.current = true;
        onPick(document);
        onClose();
      }}
    />
  );
  if (phone) {
    return (
      <Sheet onOpenChange={onOpenChange} open>
        <SheetContent
          {...place}
          className="h-[85dvh] gap-0 rounded-t-2xl border-0 data-[state=open]:duration-300"
          showCloseButton={false}
          side="bottom"
          tabIndex={-1}
        >
          <div className="flex items-center justify-between pt-1.5 pr-1.5 pl-4">
            <SheetTitle className="text-base leading-6 font-semibold">{NAME}</SheetTitle>
            <SheetClose aria-label="Close" className={cn(iconButtonClass, "ub-ring size-11")}>
              <XIcon className="size-4" />
            </SheetClose>
          </div>
          {list}
        </SheetContent>
      </Sheet>
    );
  }
  return (
    <Popover modal onOpenChange={onOpenChange} open>
      <PopoverAnchor virtualRef={anchor as RefObject<HTMLButtonElement>} />
      <PopoverContent
        {...place}
        align="start"
        aria-label={NAME}
        className="flex h-90 max-h-(--radix-popover-content-available-height) w-90 flex-col overflow-hidden p-0"
        collisionPadding={12}
        side="top"
        tabIndex={-1}
      >
        {list}
      </PopoverContent>
    </Popover>
  );
}

type Problem = "signed_out" | "failed";

function Documents({ hint, onPick }: { hint: string; onPick: (document: ReadableDocument) => void }) {
  const [documents, setDocuments] = useState(knownDocuments);
  const [problem, setProblem] = useState<Problem | null>(null);
  // Bumped by Retry to read the list again.
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let current = true;
    readDocuments(FRESH_MS).then(
      (read) => {
        if (current) setDocuments(read);
      },
      (error: unknown) => {
        console.error("documents_to_ask_about_failed", error);
        if (current) setProblem(error instanceof DocumentListError && error.status === 401 ? "signed_out" : "failed");
      },
    );
    return () => {
      current = false;
    };
  }, [attempt]);

  const sorted = useMemo(
    () => [...(documents ?? [])].sort((a, b) => a.title.localeCompare(b.title, "en", { numeric: true })),
    [documents],
  );
  const terms = searchTerms(query);
  const found = sorted.filter(({ title }) => matchesEvery([title], terms));
  const rows = found.slice(0, MOST_ROWS);
  const active = rows.some(({ id }) => id === selected) ? selected : (rows[0]?.id ?? "");

  function retry() {
    setProblem(null);
    setAttempt((value) => value + 1);
    // The button goes with the problem.
    root.current?.querySelector("input")?.focus();
  }

  const cut = found.length > rows.length ? `Showing ${rows.length} of ${found.length}. Type to find the rest.` : null;
  const words =
    documents === null
      ? "Loading your documents"
      : documents.length === 0
        ? "There are no documents you can read yet."
        : found.length === 0
          ? `No title matches “${query.trim()}”.`
          : null;
  return (
    <Command
      className="min-h-0 flex-1 rounded-none bg-transparent"
      label="Search titles"
      onValueChange={setSelected}
      ref={root}
      shouldFilter={false}
      value={active}
    >
      <CommandInput
        maxLength={200}
        onValueChange={(next) => {
          setQuery(next);
          setSelected("");
        }}
        placeholder={hint}
        value={query}
      />
      {documents === null && problem ? (
        // Its button's own Enter isn't the list's.
        <div className="p-3" onKeyDown={(event: KeyboardEvent) => event.key === "Enter" && event.stopPropagation()}>
          <InlineAlert action={problem === "signed_out" ? SIGN_IN : { label: "Retry", onClick: retry }}>
            {problem === "signed_out" ? SESSION_ENDED : "Your documents couldn't be loaded."}
          </InlineAlert>
        </div>
      ) : (
        <>
          <p className={words ? "m-0 px-4 py-6 text-center text-sm wrap-anywhere text-foreground-3" : "sr-only"} role="status">
            {words ?? cut ?? (terms.length > 0 ? `${found.length} ${found.length === 1 ? "document" : "documents"}` : null)}
          </p>
          <CommandList className="max-h-none min-h-0 flex-1 overscroll-contain p-1.5" label="Documents">
            {rows.map((document) => (
              <CommandItem
                className="items-start gap-2.5 text-sm leading-5 max-md:min-h-11 max-md:py-3 pointer-coarse:min-h-11 pointer-coarse:py-3"
                key={document.id}
                onSelect={() => onPick(document)}
                value={document.id}
              >
                <FileTextIcon className="mt-0.5 size-4 shrink-0 text-foreground-3" />
                <span className="line-clamp-2 min-w-0 wrap-anywhere">{document.title}</span>
              </CommandItem>
            ))}
          </CommandList>
          {/* The status line says it to a screen reader. */}
          {cut ? (
            <p aria-hidden="true" className="m-0 border-t border-divider px-4 py-2 text-xs leading-4 text-muted-foreground">
              {cut}
            </p>
          ) : null}
        </>
      )}
      <ActiveRowName active={active} rows={rows.map(({ id }) => id).join("\n")} />
    </Command>
  );
}
