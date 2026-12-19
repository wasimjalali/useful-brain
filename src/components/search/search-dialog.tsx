"use client";

import { Fragment, useState, type ComponentType, type KeyboardEvent, type ReactNode, type SVGProps } from "react";

import {
  CornerDownLeftIcon,
  FileTextIcon,
  MessageSquareIcon,
} from "@/components/icons";
import { SEARCH_WINDOW } from "@/components/shell/overlay-windows";
import { isShortcut } from "@/components/shell/shortcuts";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Dialog } from "@/ui/dialog";
import { EmptyState } from "@/ui/empty-state";
import { Kbd } from "@/ui/kbd";
import { SEARCH_QUERY_MAX, type MatchRange, type SearchSnippet } from "@/lib/contracts/library";
import type { SearchChatRowView, SearchDocumentRowView } from "@/lib/contracts/library-view";
import { cn } from "@/lib/utils";

import { emptyText, paletteGroups, stepTab, TAB_LABEL, TABS, type GroupKind, type PaletteTab } from "./palette-view";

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
export type PaletteActionRow = { id: string; label: string; icon: Icon; shortcut?: string };
export type PalettePageRow = { id: string; label: string; href: string; icon: Icon };

const ROW =
  "group w-full px-3 py-0 text-left text-[13px] data-[selected=true]:bg-fill data-[selected=true]:text-foreground";
const ICON = "size-4 shrink-0 text-foreground-3";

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
  onQueryChange: (value: string) => void;
  onTabChange: (tab: PaletteTab) => void;
  onRunAction: (id: string) => void;
  onOpenPage: (href: string) => void;
  onOpenChat: (chatId: string) => void;
  onOpenDocument: (documentId: string) => void;
  onAskDocument: (documentId: string) => void;
  onClose: () => void;
}) {
  // The active row, held here so a new tab starts with none: its rows mount afresh and cmdk picks the first one.
  const [selected, setSelected] = useState("");
  const groups = paletteGroups(tab, query);
  const rowsOf: Record<GroupKind, number> = {
    actions: actions.length,
    pages: pages.length,
    chats: chats.length,
    documents: documents.length,
  };
  const shown = groups.some((group) => rowsOf[group.kind] > 0);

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
    if (event.key === "Tab" && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      event.stopPropagation();
      showTab(stepTab(tab, event.shiftKey ? -1 : 1));
      return;
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      // Handled here, so cmdk doesn't also open the row.
      event.preventDefault();
      if (selected.startsWith("document:")) onAskDocument(selected.slice("document:".length));
    }
  }

  // Shown on the active row only.
  const ret = (
    <CornerDownLeftIcon aria-hidden="true" className="hidden size-4 shrink-0 text-foreground-3 group-data-[selected=true]:block" />
  );

  function draw(kind: GroupKind, heading?: string): ReactNode {
    if (rowsOf[kind] === 0) return null;
    const group = (children: ReactNode) => (
      <CommandGroup className="p-0" heading={heading} key={kind}>
        {children}
      </CommandGroup>
    );
    switch (kind) {
      case "actions":
        return group(
          actions.map((action) => (
            <CommandItem className={`${ROW} h-10`} key={action.id} onSelect={() => onRunAction(action.id)} value={`action:${action.id}`}>
              <action.icon aria-hidden="true" className={ICON} />
              <span className="min-w-0 flex-1 truncate">{action.label}</span>
              {action.shortcut ? (
                <span className="group-data-[selected=true]:hidden">
                  <Kbd>{action.shortcut}</Kbd>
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
              <page.icon aria-hidden="true" className={ICON} />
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
              <MessageSquareIcon aria-hidden="true" className={ICON} />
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
            <CommandItem className={`${ROW} h-14`} key={row.id} onSelect={() => onOpenDocument(row.id)} value={`document:${row.id}`}>
              <FileTextIcon aria-hidden="true" className={ICON} />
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

  const empty = emptyText(tab, query);
  const typed = query.trim() !== "";

  return (
    <Dialog ariaLabel="Search" onClose={onClose} top={SEARCH_WINDOW.top} width={SEARCH_WINDOW.width}>
      <Command
        className="app-search h-auto overflow-visible rounded-none bg-transparent text-foreground"
        label="Search chats, documents and pages"
        onKeyDown={onKeyDown}
        onValueChange={setSelected}
        shouldFilter={false}
        value={selected}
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
          <span className="pointer-events-none absolute top-[18.5px] right-4 flex">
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
                "h-6 rounded-md px-2 text-xs leading-4",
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
            <p className="px-5 pt-3 text-[13px] text-destructive" role="alert">
              {error}
            </p>
          ) : null}
          {!shown ? (
            <CommandEmpty className="px-5 py-8 text-[13px]">
              {error ? (
                <p className="text-destructive" role="alert">
                  {error}
                </p>
              ) : loading ? (
                <p className="text-foreground-3" role="status">
                  Searching
                </p>
              ) : (
                <EmptyState compact description={empty.description} live title={empty.title} />
              )}
            </CommandEmpty>
          ) : null}
          <CommandList className="max-h-[420px] p-2" hidden={!shown} label="Results">
            {/* Keyed by the tab, so a new tab mounts its rows afresh and its first row is picked. */}
            <Fragment key={tab}>{groups.map((group) => draw(group.kind, group.heading))}</Fragment>
          </CommandList>
        </div>
        <div className="flex h-10 items-center gap-4 border-t border-border px-4 text-xs leading-4 text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <Kbd>↑↓</Kbd> Move
          </span>
          <span className="flex items-center gap-1.5">
            <Kbd>↵</Kbd> Open
          </span>
          <span className="flex items-center gap-1.5">
            <Kbd>⌘↵</Kbd> Ask about this
          </span>
          <span className="flex items-center gap-1.5">
            <Kbd>tab</Kbd> Filter
          </span>
          {typed ? (
            <span className="ml-auto tabular-nums">{`${chats.length} ${chats.length === 1 ? "chat" : "chats"} · ${documents.length} ${documents.length === 1 ? "document" : "documents"}`}</span>
          ) : null}
        </div>
      </Command>
    </Dialog>
  );
}
