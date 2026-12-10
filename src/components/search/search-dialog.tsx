"use client";

import type { KeyboardEvent, ReactNode } from "react";

import {
  CornerDownLeftIcon,
  FileTextIcon,
  MessageSquareIcon,
} from "@/components/icons";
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
import type { MatchRange } from "@/lib/contracts/library";
import type { SearchChatRowView, SearchDocumentRowView } from "@/lib/contracts/library-view";

import "./search.css";

function Matched({ text, ranges }: { text: string; ranges: MatchRange[] }) {
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    if (start < cursor || end <= start || end > text.length) continue;
    if (start > cursor) parts.push(text.slice(cursor, start));
    parts.push(
      <span key={start} style={{ fontWeight: 600 }}>
        {text.slice(start, end)}
      </span>,
    );
    cursor = end;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}

/** A chat row; `count` is how many chats share its title (set when more than one). */
export type SearchChatRow = SearchChatRowView & { count?: number };

type Item =
  | { kind: "chat"; row: SearchChatRow }
  | { kind: "document"; row: SearchDocumentRowView };

const itemValue = (item: Item) => `${item.kind}:${item.row.id}`;

const ROW =
  "group w-full px-3 py-0 text-left text-[13px] data-[selected=true]:bg-fill data-[selected=true]:text-foreground";

/**
 * Cmd+K: the base Command parts (cmdk) in the app's window. cmdk owns the keyboard (arrows, Home, End, Enter) and the
 * active row; its filter is off, since the server ranks the results. Cmd+Enter asks about the active document.
 */
export function SearchDialog({
  query,
  chats,
  documents,
  loading,
  error = null,
  onQueryChange,
  onOpenChat,
  onOpenDocument,
  onAskDocument,
  onClose,
}: {
  query: string;
  chats: SearchChatRow[];
  documents: SearchDocumentRowView[];
  loading: boolean;
  /** Set when the search itself failed; shown instead of an empty result. */
  error?: string | null;
  onQueryChange: (value: string) => void;
  onOpenChat: (chatId: string) => void;
  onOpenDocument: (documentId: string) => void;
  onAskDocument: (documentId: string) => void;
  onClose: () => void;
}) {
  const items: Item[] = [
    ...chats.map((row) => ({ kind: "chat" as const, row })),
    ...documents.map((row) => ({ kind: "document" as const, row })),
  ];

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
    // Handled here, so cmdk doesn't also open the row. cmdk marks the active row aria-selected.
    event.preventDefault();
    const active = event.currentTarget.querySelector('[cmdk-item][aria-selected="true"]')?.getAttribute("data-value");
    const item = items.find((candidate) => itemValue(candidate) === active);
    if (item?.kind === "document") onAskDocument(item.row.id);
  }

  // Shown on the active row only.
  const ret = (
    <CornerDownLeftIcon aria-hidden="true" className="hidden size-4 shrink-0 text-foreground-3 group-data-[selected=true]:block" />
  );

  return (
    <Dialog ariaLabel="Search" onClose={onClose} top={112} width={640}>
      <Command
        className="app-search h-auto overflow-visible rounded-none bg-transparent text-foreground"
        label="Search chats and documents"
        onKeyDown={onKeyDown}
        shouldFilter={false}
        vimBindings={false}
      >
        <div className="relative">
          <CommandInput
            className="h-6 min-w-0 flex-1 py-0 pr-10 text-lg leading-6"
            onValueChange={onQueryChange}
            placeholder="Search chats and documents"
            value={query}
          />
          <span className="pointer-events-none absolute top-[18.5px] right-4 flex">
            <Kbd>esc</Kbd>
          </span>
        </div>
        {items.length === 0 ? (
          <CommandEmpty className="px-5 py-8 text-[13px]">
            {loading ? (
              <p className="text-foreground-3" role="status">
                Searching
              </p>
            ) : error ? (
              <p className="text-destructive" role="alert">
                {error}
              </p>
            ) : query.trim() ? (
              <EmptyState compact description="Try another word, or ask about it in a chat." live title={`No results for “${query}”`} />
            ) : (
              <EmptyState compact live title="Type to search your chats and documents" />
            )}
          </CommandEmpty>
        ) : null}
        <CommandList className="max-h-[420px] p-2" hidden={items.length === 0} label="Results">
          {chats.length > 0 ? (
            <CommandGroup className="p-0" heading="Chats">
              {chats.map((row) => {
                const item: Item = { kind: "chat", row };
                return (
                  <CommandItem
                    className={`${ROW} h-10`}
                    key={row.id}
                    onSelect={() => onOpenChat(row.id)}
                    value={itemValue(item)}
                  >
                    <MessageSquareIcon aria-hidden="true" className="size-4 shrink-0 text-foreground-3" />
                    <span className="min-w-0 flex-1 truncate">
                      <Matched ranges={row.titleMatches} text={row.title} />
                      {row.count && row.count > 1 ? (
                        <span className="ml-2 text-xs leading-4 text-muted-foreground">{`${row.count} chats`}</span>
                      ) : null}
                    </span>
                    <span className="text-xs leading-4 text-muted-foreground tabular-nums group-data-[selected=true]:hidden">
                      {row.dateLabel}
                    </span>
                    {ret}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          ) : null}
          {documents.length > 0 ? (
            <CommandGroup className="p-0" heading="Documents">
              {documents.map((row) => {
                const item: Item = { kind: "document", row };
                return (
                  <CommandItem
                    className={`${ROW} h-14`}
                    key={row.id}
                    onSelect={() => onOpenDocument(row.id)}
                    value={itemValue(item)}
                  >
                    <FileTextIcon aria-hidden="true" className="size-4 shrink-0 text-foreground-3" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">
                        <Matched ranges={row.titleMatches} text={row.title} />
                      </span>
                      {row.snippet ? (
                        <span className="block truncate text-xs leading-4 text-muted-foreground">{row.snippet}</span>
                      ) : null}
                    </span>
                    <span className="text-xs leading-4 text-muted-foreground">{row.department}</span>
                    {ret}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          ) : null}
        </CommandList>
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
          <span className="ml-auto tabular-nums">{`${chats.length} ${chats.length === 1 ? "chat" : "chats"} · ${documents.length} ${documents.length === 1 ? "document" : "documents"}`}</span>
        </div>
      </Command>
    </Dialog>
  );
}
