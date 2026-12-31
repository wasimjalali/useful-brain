"use client";

import { useEffect, useMemo, useState } from "react";

import { MoonIcon, SettingsIcon, SquarePenIcon, SunIcon } from "@/components/icons";
import { useWorkspaceBranding } from "@/components/shell/workspace-branding";
import { useShell } from "@/components/shell/shell-context";
import { SEARCH_QUERY_MAX, type ChatSearchHit, type SearchResponse } from "@/lib/contracts/library";
import type { SearchDocumentRowView } from "@/lib/contracts/library-view";
import { departmentLabel } from "@/lib/labels";
import { findMatches, searchTerms } from "@/lib/search/match";
import { useTheme } from "@/lib/theme";

import { documentHref } from "./document-href";
import { matchesEvery, palettePages, RECENT_CHATS, type PaletteTab } from "./palette-view";
import { fetchSearch } from "./search-client";
import { SearchDialog, type PaletteActionRow, type SearchChatRow, type TypoNotice } from "./search-dialog";

const DEBOUNCE_MS = 200;
const MIN_QUERY = 2;
/** The server's cap per group; local title matches fill up to it. */
const RESULT_LIMIT = 8;
const DAY_MS = 86_400_000;

function dateLabel(updatedAt: number | undefined, now: number): string {
  if (updatedAt === undefined) {
    return "";
  }
  const days = Math.floor((now - updatedAt) / DAY_MS);
  if (days < 1) return "Today";
  if (days < 7) return `${days}d`;
  if (days < 30) return `${Math.floor(days / 7)}w`;
  return `${Math.floor(days / 30)}mo`;
}

const normalizeTitle = (title: string) => title.trim().replace(/\s+/g, " ").toLowerCase();

/** A chat to list; `local` is a title match from the shell's own list, which doesn't know whether it was refused. */
type ChatHit = ChatSearchHit & { local?: boolean };

/**
 * One row per distinct normalized title, at the position of its first hit. The row opens the
 * most recently updated chat of the group (the server's order breaks ties and covers hits whose
 * date the sidebar cache lacks), and shows that chat's snippet.
 */
export function groupChatsByTitle(
  hits: ChatHit[],
  updatedAt: Map<string, number>,
  now: number,
): SearchChatRow[] {
  const groups = new Map<string, ChatHit[]>();
  for (const hit of hits) {
    const key = normalizeTitle(hit.title);
    const group = groups.get(key);
    if (group) group.push(hit);
    else groups.set(key, [hit]);
  }
  return [...groups.values()].map((group) => {
    // Server order is by relevance then updated_at, so the first hit wins unless both timestamps are known
    // and a later one is strictly newer. A missing timestamp (stale sidebar cache) never loses. A refused chat
    // never stands for one the server says got an answer; a title match alone doesn't say.
    const answered = group.filter((hit) => !hit.refused && !hit.local);
    const best = (answered.length > 0 ? answered : group).reduce((a, b) => {
      const ta = updatedAt.get(a.id);
      const tb = updatedAt.get(b.id);
      return ta !== undefined && tb !== undefined && tb > ta ? b : a;
    });
    return {
      id: best.id,
      title: best.title,
      titleMatches: best.titleMatches,
      snippet: best.snippet,
      dateLabel: dateLabel(updatedAt.get(best.id), now),
      ...(group.length > 1 ? { count: group.length } : {}),
    };
  });
}

/**
 * The chats to show: before typing, the newest ones; after, the server's hits (with snippets) first, then the shell's
 * chats whose titles hold every word, so a title match shows on the first keystroke without waiting for the server.
 */
export function chatHits(
  conversations: Array<{ id: string; title: string; updatedAt: number }>,
  server: ChatSearchHit[],
  query: string,
): ChatHit[] {
  const newest = [...conversations].sort((a, b) => b.updatedAt - a.updatedAt);
  const terms = searchTerms(query);
  if (terms.length === 0) {
    return newest.map(({ id, title }) => ({ id, title, titleMatches: [], snippet: null }));
  }
  const seen = new Set(server.map((hit) => hit.id));
  const local = newest
    .filter((chat) => !seen.has(chat.id) && terms.every((term) => chat.title.toLowerCase().includes(term)))
    .map(({ id, title }) => ({
      id,
      title,
      titleMatches: findMatches(title, terms, "substring"),
      snippet: null,
      local: true,
    }));
  return [...server, ...local];
}

type Settled = { query: string; exact: boolean; error: string | null };

export function SearchHost({
  documentsFor,
  onClose,
}: {
  /** Opens on the Documents tab with this already searched for. */
  documentsFor?: string;
  onClose: () => void;
}) {
  const { conversations, identity, navigate, newChat, openSettings } = useShell();
  const { sample } = useWorkspaceBranding();
  const { resolved, setChoice } = useTheme();
  const [query, setQuery] = useState(() => (documentsFor ?? "").trim().slice(0, SEARCH_QUERY_MAX));
  const [tab, setTab] = useState<PaletteTab>(documentsFor === undefined ? "all" : "documents");
  // The last answer the server gave, kept on screen while the next query loads.
  const [results, setResults] = useState<SearchResponse | null>(null);
  // The last query the server answered or failed on.
  const [settled, setSettled] = useState<Settled | null>(null);
  // The query the person asked to search exactly as typed; typing another one corrects typos again.
  const [exactQuery, setExactQuery] = useState<string | null>(null);
  // Bumped by Retry to run the same search again.
  const [attempt, setAttempt] = useState(0);
  const [now] = useState(() => Date.now());

  const q = query.trim();
  const remote = q.length >= MIN_QUERY;
  const terms = searchTerms(q);
  const pages = palettePages(identity?.isAdmin ?? false, sample).filter((page) =>
    matchesEvery([page.label, ...page.keywords], terms),
  );
  const dark = resolved === "dark";
  const actions = (
    [
      {
        id: "new-chat",
        label: "New chat",
        description: "Start a fresh question.",
        icon: SquarePenIcon,
        shortcut: "N",
        keywords: ["start", "ask"],
      },
      {
        id: "settings",
        label: "Settings",
        description: "Theme, account and workspace.",
        icon: SettingsIcon,
        keywords: ["preferences", "account", "profile"],
      },
      {
        id: "theme",
        label: dark ? "Switch to light theme" : "Switch to dark theme",
        description: "Change how the app looks.",
        icon: dark ? SunIcon : MoonIcon,
        keywords: ["theme", "appearance", "dark", "light"],
      },
    ] satisfies Array<PaletteActionRow & { keywords: string[] }>
  ).filter((action) => matchesEvery([action.label, ...action.keywords], terms));
  // A page or an action the words name is an exact match, so they aren't a typo.
  const exact = exactQuery === q || pages.length > 0 || actions.length > 0;
  const answered = settled?.query === q && settled.exact === exact;
  const loading = remote && !answered;
  const error = remote && answered ? settled.error : null;

  useEffect(() => {
    if (!remote) {
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetchSearch(q, exact, controller.signal).then(
        (data) => {
          if (controller.signal.aborted) return;
          setResults(data);
          setSettled({ query: q, exact, error: null });
        },
        (failure: unknown) => {
          // A dropped request is the next keystroke's doing, not a failure.
          if (controller.signal.aborted) return;
          setSettled({ query: q, exact, error: failure instanceof Error ? failure.message : String(failure) });
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, exact, remote, attempt]);

  const server = remote ? results : null;

  const updatedAt = useMemo(
    () => new Map(conversations.map((conversation) => [conversation.id, conversation.updatedAt])),
    [conversations],
  );
  const hits = chatHits(conversations, server?.chats ?? [], q);
  const chats = groupChatsByTitle(q === "" && tab === "all" ? hits.slice(0, RECENT_CHATS) : hits, updatedAt, now).slice(
    0,
    q === "" ? undefined : RESULT_LIMIT,
  );
  const documents: SearchDocumentRowView[] = (server?.documents ?? []).map((hit) => ({
    id: hit.id,
    title: hit.title,
    titleMatches: hit.titleMatches,
    department: hit.department ? departmentLabel(hit.department) : "General",
    section: hit.section,
    snippet: hit.snippet,
    passage: hit.passage,
  }));

  let typo: TypoNotice | undefined;
  if (server?.correctedQuery) {
    typo = { kind: "corrected", query: server.correctedQuery, onChoose: () => setExactQuery(q) };
  } else if (server?.suggestedQuery && answered) {
    // Only for the words now in the field: taking an older offer would drop what was typed since.
    const suggested = server.suggestedQuery.slice(0, SEARCH_QUERY_MAX);
    typo = { kind: "suggested", query: suggested, onChoose: () => setQuery(suggested) };
  }

  function go(href: string) {
    onClose();
    navigate(href);
  }

  function runAction(id: string) {
    onClose();
    if (id === "new-chat") {
      // A navigation follows, so skip the history entry newChat would add.
      newChat({ chosen: true, pushUrl: false });
      navigate("/chat");
    } else if (id === "settings") {
      openSettings();
    } else if (id === "theme") {
      setChoice(dark ? "light" : "dark");
    }
  }

  return (
    <SearchDialog
      actions={actions}
      chats={chats}
      typo={typo}
      documents={documents}
      error={error}
      onRetry={() => {
        setSettled(null);
        setAttempt((value) => value + 1);
      }}
      loading={loading}
      onAskDocument={(id) => {
        newChat({ pushUrl: false });
        go(`/chat?scope=${encodeURIComponent(id)}`);
      }}
      onClose={onClose}
      onOpenChat={(id) => go(`/chat/${encodeURIComponent(id)}`)}
      onOpenDocument={(id, section) => go(documentHref(id, section))}
      onOpenPage={go}
      onQueryChange={setQuery}
      onRunAction={runAction}
      onTabChange={setTab}
      pages={pages}
      query={query}
      tab={tab}
    />
  );
}
