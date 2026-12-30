"use client";

import { Fragment, memo, useLayoutEffect, useRef, useState, type ComponentType, type KeyboardEvent, type ReactNode, type SVGProps } from "react";

import {
  CornerDownLeftIcon,
  FileTextIcon,
  MessageSquareIcon,
  XIcon,
} from "@/components/icons";
import { Markdown, type MarkRenderers } from "@/components/markdown/markdown";
import { SIGN_IN } from "@/components/auth/sign-in-again";
import { SEARCH_WINDOW } from "@/components/shell/overlay-windows";
import { ariaShortcut, shortcutKeys, useIsMac } from "@/components/shell/platform";
import { isShortcut } from "@/components/shell/shortcuts";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Button, iconButtonClass } from "@/ui/button";
import { Dialog } from "@/ui/dialog";
import { InlineAlert } from "@/ui/inline-alert";
import { EmptyState } from "@/ui/empty-state";
import { Kbd, KeyCombo } from "@/ui/kbd";
import { SEARCH_QUERY_MAX, type MarkedText, type MatchRange, type SearchSnippet } from "@/lib/contracts/library";
import type { SearchChatRowView, SearchDocumentRowView } from "@/lib/contracts/library-view";
import { cn } from "@/lib/utils";

import { emptyText, paletteGroups, stepTab, TAB_LABEL, TABS, type GroupKind, type PaletteTab } from "./palette-view";

import { SEARCH_SIGNED_OUT } from "./search-client";

import "./search.css";

/** Text with its matched ranges in <mark>; the ranges come from the server, so no markup is parsed. */
function Marked({ text, ranges }: { text: string; ranges: MatchRange[] }) {
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    if (start < cursor || end <= start || end > text.length) continue;
    if (start > cursor) parts.push(text.slice(cursor, start));
    parts.push(<mark key={start}>{text.slice(start, end)}</mark>);
    cursor = end;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}

function Snippet({ section, snippet }: { section?: string | null; snippet: SearchSnippet | null }) {
  if (!snippet && !section) return null;
  return (
    <span className="block truncate text-xs leading-4 text-muted-foreground">
      {section ? <span className="text-foreground-2">{snippet ? `${section} · ` : section}</span> : null}
      {snippet ? <Marked ranges={snippet.matches} text={snippet.text} /> : null}
    </span>
  );
}

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

/** A chat row; `count` is how many chats share its title (set when more than one). */
export type SearchChatRow = SearchChatRowView & { count?: number };
/** `shortcut` is the letter held with ⌘ (Ctrl off the Mac), as in "N". */
export type PaletteActionRow = { id: string; label: string; description: string; icon: Icon; shortcut?: string };
export type PalettePageRow = { id: string; label: string; description: string; href: string; icon: Icon };

/** The keys cmdk moves the active row with. */
const LIST_KEYS = new Set(["ArrowDown", "ArrowUp", "Home", "End"]);

const ROW =
  "app-search-row group w-full gap-2.5 px-2.5 py-0 text-left text-[13px] data-[selected=true]:bg-fill data-[selected=true]:text-foreground";

/** A row's kind, as its icon in a small tile. */
function KindIcon({ icon: Glyph }: { icon: Icon }) {
  return (
    <span aria-hidden="true" className="app-search-kind">
      <Glyph className="size-3.5" />
    </span>
  );
}

/**
 * `corrected`: the typed words found nothing, so the results are for `query`; choosing goes back to the typed words.
 * `suggested`: the results are for the typed words; choosing searches `query`.
 */
export type TypoNotice = { kind: "corrected" | "suggested"; query: string; onChoose: () => void };

/**
 * One line over the results about a typo, or nothing. The status element stays in the page, empty, because some screen
 * readers only announce a change inside one they already know.
 */
export function SearchTypoLine({ typo }: { typo?: TypoNotice }) {
  // Tab moves the tabs, so Shift+Enter works from the field, and a click leaves focus there.
  const choose = (label: string) => (
    <button
      aria-keyshortcuts="Shift+Enter"
      className="rounded-sm font-medium text-foreground underline underline-offset-2 hover:no-underline active:text-muted-foreground"
      onClick={typo?.onChoose}
      // As in the preview: Enter on the focused button is its own, not the active row's.
      onKeyDown={(event) => {
        if (event.key === "Enter") event.stopPropagation();
      }}
      onMouseDown={(event) => event.preventDefault()}
      tabIndex={-1}
      type="button"
    >
      {label}
    </button>
  );
  return (
    <div className={cn("flex items-center gap-2 text-[13px] leading-5 text-muted-foreground", typo && "px-5 pt-3")}>
      <p className="min-w-0 truncate" role="status">
        {typo?.kind === "corrected" ? (
          <>
            Showing results for <span className="font-medium text-foreground">{typo.query}</span>
          </>
        ) : null}
        {typo?.kind === "suggested" ? <>Did you mean {choose(typo.query)}?</> : null}
      </p>
      {typo ? (
        <span className="flex shrink-0 items-center gap-2">
          {typo.kind === "corrected" ? choose("Search exact words") : null}
          <span aria-hidden="true" className="inline-flex max-md:hidden">
            <KeyCombo keys={["⇧", "↵"]} />
          </span>
        </span>
      ) : null}
    </div>
  );
}

function SearchError({ action, children }: { action: { label: string; onClick: () => void }; children: string }) {
  return (
    // The button is the field's neighbour, so pressing it must not take focus, and its own Enter isn't the row's.
    <div onKeyDown={(event) => event.key === "Enter" && event.stopPropagation()} onMouseDown={(event) => event.preventDefault()}>
      <InlineAlert action={action}>{children}</InlineAlert>
    </div>
  );
}

/**
 * Names the active row on the field (`aria-activedescendant`), which is how a screen reader hears it. cmdk 1.1.1 does so
 * only after an arrow key: not for the preselected first row, nor for the one that takes over when new results drop the
 * active row. A part of its own inside Command, so it runs once the window's content is in the page.
 */
function ActiveRowName({ active, rows, tab }: { active: string; rows: string; tab: PaletteTab }) {
  const here = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const root = here.current?.closest("[cmdk-root]");
    const input = root?.querySelector("[cmdk-input]");
    const row = [...(root?.querySelectorAll("[cmdk-item]") ?? [])].find((each) => each.getAttribute("data-value") === active);
    if (row) input?.setAttribute("aria-activedescendant", row.id);
    else input?.removeAttribute("aria-activedescendant");
  }, [active, rows, tab]);
  return <span hidden ref={here} />;
}

/**
 * Cmd+K: the base Command parts (cmdk) in the app's window, with its filter off: the host filters and the server
 * ranks. cmdk owns the arrows, Home, End and Enter. Tab and Shift+Tab move between the tabs and keep focus in the
 * field; Cmd+Enter asks about the active document; Cmd+K closes.
 */
export function SearchDialog({
  query,
  tab,
  actions,
  pages,
  chats,
  documents,
  loading,
  error = null,
  onRetry,
  typo,
  onQueryChange,
  onTabChange,
  onRunAction,
  onOpenPage,
  onOpenChat,
  onOpenDocument,
  onAskDocument,
  onClose,
}: {
  query: string;
  tab: PaletteTab;
  actions: PaletteActionRow[];
  pages: PalettePageRow[];
  chats: SearchChatRow[];
  documents: SearchDocumentRowView[];
  /** A search is on its way and none for this query has come back yet. */
  loading: boolean;
  /** Set when the search itself failed. */
  error?: string | null;
  /** Runs the failed search again. */
  onRetry: () => void;
  /** Set when a typed word looks like a typo. */
  typo?: TypoNotice;
  onQueryChange: (value: string) => void;
  onTabChange: (tab: PaletteTab) => void;
  onRunAction: (id: string) => void;
  onOpenPage: (href: string) => void;
  onOpenChat: (chatId: string) => void;
  /** Opens the reader at the matched section, or at the top when the match is before the first heading. */
  onOpenDocument: (documentId: string, section: string | null) => void;
  onAskDocument: (documentId: string) => void;
  onClose: () => void;
}) {
  // The row cmdk last made active; cleared on a new tab, so it starts on its first row.
  const isMac = useIsMac();
  const [selected, setSelected] = useState("");
  // The tab and words the person last moved through the list on. Until they move, the first row is the active one, so
  // documents that arrive above a chat title take over.
  const [movedOn, setMovedOn] = useState<string | null>(null);
  const listKey = `${tab}\n${query}`;
  const groups = paletteGroups(tab, query);
  const valuesOf: Record<GroupKind, string[]> = {
    actions: actions.map((row) => `action:${row.id}`),
    pages: pages.map((row) => `page:${row.id}`),
    chats: chats.map((row) => `chat:${row.id}`),
    documents: documents.map((row) => `document:${row.id}`),
  };
  // Every row the list shows, in order, whatever its kind.
  const values = groups.flatMap((group) => valuesOf[group.kind]);
  const shown = values.length > 0;
  const results = values.length;
  // The active row, or the first one when it left the list: cmdk reselects only when the last row it drops was the
  // active one, so new results would otherwise leave no row active, no preview and Enter doing nothing.
  const active = movedOn === listKey && values.includes(selected) ? selected : (values[0] ?? "");
  // The fallback is remembered, so a row that left the list doesn't become active again when later results bring it
  // back: the first row took over.
  if (active !== selected) setSelected(active);

  // Pages are matched here, on the words as typed. After a failed search Shift+Enter belongs to the error's button.
  const typoShown = tab === "pages" || error ? undefined : typo;

  // What a failed search offers: Sign in when the session ended, else Retry.
  const fix = error === SEARCH_SIGNED_OUT ? SIGN_IN : { label: "Retry", onClick: onRetry };

  function showTab(next: PaletteTab) {
    if (next === tab) return;
    setSelected("");
    onTabChange(next);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    // A key that ends an IME composition (picking a candidate) belongs to the composition.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (isShortcut(event.nativeEvent, "k")) {
      event.preventDefault();
      if (!event.repeat) onClose();
      return;
    }
    if (LIST_KEYS.has(event.key)) setMovedOn(listKey);
    if (event.key === "Tab" && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      event.stopPropagation();
      showTab(stepTab(tab, event.shiftKey ? -1 : 1));
      return;
    }
    if (event.key === "Enter" && event.shiftKey && event.repeat) {
      // The held key already took the typo line's choice, and that line may be gone: a repeat must not open a row.
      event.preventDefault();
      return;
    }
    // Tab moves the tabs, so the error's button answers to Shift+Enter, and to Enter when no row would take it.
    // A focused button's own Enter stops before it gets here.
    if (error && event.key === "Enter" && (event.shiftKey || !shown) && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      fix.onClick();
      return;
    }
    if (typoShown && event.key === "Enter" && event.shiftKey && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      typoShown.onChoose();
      return;
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      // Handled here, so cmdk doesn't also open the row.
      event.preventDefault();
      if (active.startsWith("document:")) onAskDocument(active.slice("document:".length));
    }
  }

  // Shown on the active row only.
  const ret = (
    <CornerDownLeftIcon aria-hidden="true" className="hidden size-4 shrink-0 text-foreground-3 group-data-[selected=true]:block" />
  );

  function draw(kind: GroupKind, heading?: string): ReactNode {
    if (valuesOf[kind].length === 0) return null;
    const group = (children: ReactNode) => (
      <CommandGroup className="p-0" heading={heading} key={kind}>
        {children}
      </CommandGroup>
    );
    switch (kind) {
      case "actions":
        return group(
          actions.map((action) => (
            <CommandItem
              aria-keyshortcuts={action.shortcut ? ariaShortcut(isMac, action.shortcut) : undefined}
              className={`${ROW} h-10`}
              key={action.id}
              onSelect={() => onRunAction(action.id)}
              value={`action:${action.id}`}
            >
              <KindIcon icon={action.icon} />
              <span className="min-w-0 flex-1 truncate">{action.label}</span>
              {action.shortcut ? (
                <span aria-hidden="true" className="group-data-[selected=true]:hidden max-md:hidden">
                  <KeyCombo keys={shortcutKeys(isMac, action.shortcut)} />
                </span>
              ) : null}
              {ret}
            </CommandItem>
          )),
        );
      case "pages":
        return group(
          pages.map((page) => (
            <CommandItem className={`${ROW} h-10`} key={page.id} onSelect={() => onOpenPage(page.href)} value={`page:${page.id}`}>
              <KindIcon icon={page.icon} />
              <span className="min-w-0 flex-1 truncate">{page.label}</span>
              {ret}
            </CommandItem>
          )),
        );
      case "chats":
        return group(
          chats.map((row) => (
            <CommandItem
              className={cn(ROW, row.snippet ? "h-14" : "h-10")}
              key={row.id}
              onSelect={() => onOpenChat(row.id)}
              value={`chat:${row.id}`}
            >
              <KindIcon icon={MessageSquareIcon} />
              <span className="min-w-0 flex-1">
                <span className="block truncate">
                  <Marked ranges={row.titleMatches} text={row.title} />
                  {row.count && row.count > 1 ? (
                    <span className="ml-2 text-xs leading-4 text-muted-foreground">{`${row.count} chats`}</span>
                  ) : null}
                </span>
                <Snippet snippet={row.snippet} />
              </span>
              <span className="text-xs leading-4 text-muted-foreground tabular-nums group-data-[selected=true]:hidden">
                {row.dateLabel}
              </span>
              {ret}
            </CommandItem>
          )),
        );
      case "documents":
        return group(
          documents.map((row) => (
            <CommandItem className={`${ROW} h-14`} key={row.id} onSelect={() => onOpenDocument(row.id, row.section)} value={`document:${row.id}`}>
              <KindIcon icon={FileTextIcon} />
              <span className="min-w-0 flex-1">
                <span className="block truncate">
                  <Marked ranges={row.titleMatches} text={row.title} />
                </span>
                <Snippet section={row.section} snippet={row.snippet} />
              </span>
              <span className="text-xs leading-4 text-muted-foreground group-data-[selected=true]:hidden">{row.department}</span>
              {ret}
            </CommandItem>
          )),
        );
    }
  }

  const empty = emptyText(tab, typoShown?.kind === "corrected" ? typoShown.query : query);
  const typed = query.trim() !== "";
  const preview = previewOf(active, { documents, chats, pages, actions });

  return (
    <Dialog ariaLabel="Search" onClose={onClose} top={SEARCH_WINDOW.top} width={SEARCH_WINDOW.width}>
      <Command
        className="app-search h-auto overflow-visible rounded-none bg-transparent text-foreground"
        label="Search chats, documents and pages"
        onKeyDown={onKeyDown}
        onValueChange={setSelected}
        shouldFilter={false}
        value={active}
        vimBindings={false}
      >
        <div className="relative">
          <CommandInput
            className="h-6 min-w-0 flex-1 py-0 pr-10 text-lg leading-6"
            maxLength={SEARCH_QUERY_MAX}
            onValueChange={onQueryChange}
            placeholder="Search chats, documents and pages"
            value={query}
          />
          <span className="pointer-events-none absolute top-[18.5px] right-4 flex max-md:hidden">
            <Kbd>esc</Kbd>
          </span>
        </div>
        {/* The tabs never take focus: the field keeps it, so typing goes on. */}
        <div
          aria-label="Filter"
          className="flex gap-1 border-b border-border px-3 py-2"
          onMouseDown={(event) => event.preventDefault()}
          role="tablist"
        >
          {TABS.map((each) => (
            <button
              aria-controls="search-panel"
              aria-selected={each === tab}
              className={cn(
                "h-6 rounded-md px-2 max-md:h-9 max-md:px-3 text-xs leading-4 transition-[background-color,color,scale] duration-(--app-dur-tone) not-disabled:active:scale-(--app-press)",
                each === tab ? "bg-fill font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
              id={`search-tab-${each}`}
              key={each}
              onClick={() => showTab(each)}
              role="tab"
              tabIndex={-1}
              type="button"
            >
              {TAB_LABEL[each]}
            </button>
          ))}
        </div>
        {/* Focus stays in the field, so the tab change is said here. */}
        <span className="sr-only" role="status">{`${TAB_LABEL[tab]} tab`}</span>
        <div aria-labelledby={`search-tab-${tab}`} id="search-panel" role="tabpanel">
          {error && shown ? (
            <div className="px-5 pt-3">
              <SearchError action={fix}>{error}</SearchError>
            </div>
          ) : null}
          <SearchTypoLine typo={typoShown} />
          {!shown ? (
            <CommandEmpty className="px-5 py-8 text-[13px]">
              {error ? (
                <SearchError action={fix}>{error}</SearchError>
              ) : loading ? (
                <p className="text-foreground-3" role="status">
                  Searching
                </p>
              ) : (
                <EmptyState compact description={empty.description} live title={empty.title} />
              )}
            </CommandEmpty>
          ) : null}
          <div className="app-search-body" hidden={!shown}>
            <CommandList
              className="app-search-list"
              label="Results"
              onPointerMove={(event) => {
                // Over a row only: a heading or a gap picks nothing.
                if ((event.target as Element).closest("[cmdk-item]")) setMovedOn(listKey);
              }}
            >
              {/* Keyed by the tab, so a new tab mounts its rows afresh and its first row is picked. */}
              <Fragment key={tab}>{groups.map((group) => draw(group.kind, group.heading))}</Fragment>
            </CommandList>
            <PreviewPane
              onAskDocument={onAskDocument}
              onOpenChat={onOpenChat}
              onOpenDocument={onOpenDocument}
              onOpenPage={onOpenPage}
              onRunAction={onRunAction}
              preview={preview}
            />
          </div>
        </div>
        <div
          className={cn(
            "flex h-10 items-center gap-4 border-t border-border px-4 text-xs leading-4 text-muted-foreground max-md:*:data-key-hint:hidden",
            !typed && "max-md:hidden",
          )}
        >
          <span className="flex items-center gap-1.5" data-key-hint="">
            <Kbd>↑↓</Kbd> Move
          </span>
          <span className="flex items-center gap-1.5" data-key-hint="">
            <Kbd>↵</Kbd> Open
          </span>
          <span className="flex items-center gap-1.5" data-key-hint="">
            <KeyCombo keys={shortcutKeys(isMac, "↵")} /> Ask about this
          </span>
          <span className="flex items-center gap-1.5" data-key-hint="">
            <Kbd>tab</Kbd> Filter
          </span>
          {typed ? (
            <span className="ml-auto tabular-nums">{`${results} ${results === 1 ? "result" : "results"}`}</span>
          ) : null}
        </div>
        {/* Last, so cmdk has written the rows' values by the time it looks for one. */}
        <ActiveRowName active={active} rows={values.join("\n")} tab={tab} />
      </Command>
      {/* A phone has no Escape. Outside the Command, whose key handler would take Enter on it for the picked row. */}
      <button
        aria-label="Close search"
        className={cn(iconButtonClass, "ub-ring absolute top-1.5 right-1.5 size-11 md:hidden")}
        onClick={onClose}
        type="button"
      >
        <XIcon className="size-4" />
      </button>
    </Dialog>
  );
}

type Preview =
  | { kind: "document"; row: SearchDocumentRowView }
  | { kind: "chat"; row: SearchChatRow }
  | { kind: "page"; row: PalettePageRow }
  | { kind: "action"; row: PaletteActionRow };

/** The preview for cmdk's selected value (`<kind>:<id>`), or null when nothing is selected. */
function previewOf(
  selected: string,
  rows: { documents: SearchDocumentRowView[]; chats: SearchChatRow[]; pages: PalettePageRow[]; actions: PaletteActionRow[] },
): Preview | null {
  const at = selected.indexOf(":");
  const kind = selected.slice(0, at);
  const id = selected.slice(at + 1);
  const find = <T extends { id: string }>(list: T[]) => list.find((row) => row.id === id);
  switch (kind) {
    case "document": {
      const row = find(rows.documents);
      return row ? { kind, row } : null;
    }
    case "chat": {
      const row = find(rows.chats);
      return row ? { kind, row } : null;
    }
    case "page": {
      const row = find(rows.pages);
      return row ? { kind, row } : null;
    }
    case "action": {
      const row = find(rows.actions);
      return row ? { kind, row } : null;
    }
    default:
      return null;
  }
}

const PLAIN_MARKS: MarkRenderers = { highlight: (_id, _first, children) => <mark>{children}</mark> };

/** A document's matched passage, whole, as Markdown (a table stays a table) with its matches marked. */
const Passage = memo(function Passage({ passage }: { passage: MarkedText }) {
  return (
    <Markdown
      className="app-search-preview-body"
      look="passage"
      marks={passage.matches.map(([start, end], id) => ({ kind: "highlight", start, end, id }))}
      renderers={PLAIN_MARKS}
      text={passage.text}
    />
  );
});

/** How far down the pane, as a share of its height, a first match may sit before the pane scrolls to it. */
const MATCH_FOLD = 0.6;

/**
 * The active row, larger, beside the list: a document's matched section and whole passage, scrolled to its first match
 * when that is further down, with Open at this section and Ask about this; a chat's matching message; what a page or an action is for. Its buttons do what Enter and Cmd+Enter
 * do from the field, for the pointer.
 */
function PreviewPane({
  preview,
  onOpenDocument,
  onAskDocument,
  onOpenChat,
  onOpenPage,
  onRunAction,
}: {
  preview: Preview | null;
  onOpenDocument: (documentId: string, section: string | null) => void;
  onAskDocument: (documentId: string) => void;
  onOpenChat: (chatId: string) => void;
  onOpenPage: (href: string) => void;
  onRunAction: (id: string) => void;
}) {
  const isMac = useIsMac();
  const pane = useRef<HTMLElement>(null);
  const shownId = preview ? `${preview.kind}:${preview.row.id}` : null;
  const passage = preview?.kind === "document" ? preview.row.passage : null;
  useLayoutEffect(() => {
    const element = pane.current;
    if (!element) return;
    element.scrollTop = 0;
    const mark = [...element.querySelectorAll(".app-search-preview-body mark")].find((each) => each.textContent);
    if (!mark) return;
    const down = mark.getBoundingClientRect().top - element.getBoundingClientRect().top;
    if (down > element.clientHeight * MATCH_FOLD) element.scrollTop = down - element.clientHeight / 3;
  }, [shownId, passage]);
  if (!preview) return <div aria-hidden="true" className="app-search-preview" />;
  let kicker: string;
  let title: ReactNode;
  let body: ReactNode = null;
  let actions: ReactNode;
  switch (preview.kind) {
    case "document": {
      const { row } = preview;
      // The section under the document's name; a match before the first heading shows the name alone.
      kicker = row.section ? row.title : "Document";
      title = row.section ?? row.title;
      body = row.passage ? <Passage passage={row.passage} /> : null;
      actions = (
        <>
          <Button onClick={() => onOpenDocument(row.id, row.section)} size={32} variant="primary">
            {row.section ? "Open at this section" : "Open document"}
          </Button>
          <Button onClick={() => onAskDocument(row.id)} size={32}>
            Ask about this
            <span aria-hidden="true" className="inline-flex">
              <KeyCombo keys={shortcutKeys(isMac, "↵")} />
            </span>
          </Button>
        </>
      );
      break;
    }
    case "chat": {
      const { row } = preview;
      kicker = row.dateLabel ? `Chat · ${row.dateLabel}` : "Chat";
      title = row.title;
      body = row.snippet ? (
        <p className="app-search-preview-body">
          <Marked ranges={row.snippet.matches} text={row.snippet.text} />
        </p>
      ) : null;
      actions = (
        <Button onClick={() => onOpenChat(row.id)} size={32} variant="primary">
          Open chat
        </Button>
      );
      break;
    }
    case "page": {
      const { row } = preview;
      kicker = "Page";
      title = row.label;
      body = <p className="app-search-preview-body">{row.description}</p>;
      actions = (
        <Button onClick={() => onOpenPage(row.href)} size={32} variant="primary">
          {`Go to ${row.label}`}
        </Button>
      );
      break;
    }
    case "action": {
      const { row } = preview;
      kicker = "Action";
      title = row.label;
      body = <p className="app-search-preview-body">{row.description}</p>;
      actions = (
        <Button onClick={() => onRunAction(row.id)} size={32} variant="primary">
          {row.label}
        </Button>
      );
      break;
    }
  }
  return (
    // Enter on a focused preview button belongs to that button: without this, cmdk's root key handler would take it
    // and run the active row instead (a screen reader's focus mode can put focus on these buttons).
    <section
      aria-label="Preview"
      className="app-search-preview"
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.target !== event.currentTarget) event.stopPropagation();
      }}
      ref={pane}
    >
      <span className="shrink-0 truncate text-xs leading-4 text-muted-foreground">{kicker}</span>
      <h3 className="app-search-preview-title">{title}</h3>
      {body}
      <div className="app-search-preview-actions">{actions}</div>
    </section>
  );
}
