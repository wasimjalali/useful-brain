// What the Cmd+K palette lists for a tab and a query: which groups, in which order, and the empty text. Pure, so the
// rules are tested without a browser (palette-view.test.ts); search-dialog.tsx draws it, search-host.tsx fills it.
import { adminNav, PRIMARY_NAV, type NavItem } from "@/components/shell/nav";
import { findMatches } from "@/lib/search/match";

export const TABS = ["all", "chats", "documents", "pages"] as const;
export type PaletteTab = (typeof TABS)[number];
export const TAB_LABEL: Record<PaletteTab, string> = {
  all: "All",
  chats: "Chats",
  documents: "Documents",
  pages: "Pages",
};

/** How many of the newest chats All shows before the person types. */
export const RECENT_CHATS = 3;

export type GroupKind = "actions" | "pages" | "chats" | "documents";
export type PaletteGroup = { kind: GroupKind; heading?: string };

/**
 * The groups to draw, in order. All, before any typing: Actions, Pages, then the newest chats. Once the person types,
 * what they're looking for comes first: Documents (so Enter opens one), Chats, Pages, then Actions. Any other tab is its one group, with no
 * heading (the tab names it).
 */
export function paletteGroups(tab: PaletteTab, query: string): PaletteGroup[] {
  if (tab !== "all") return [{ kind: tab }];
  if (query.trim() === "") {
    return [
      { kind: "actions", heading: "Actions" },
      { kind: "pages", heading: "Pages" },
      { kind: "chats", heading: "Recent chats" },
    ];
  }
  return [
    { kind: "documents", heading: "Documents" },
    { kind: "chats", heading: "Chats" },
    { kind: "pages", heading: "Pages" },
    { kind: "actions", heading: "Actions" },
  ];
}

/** The tab Tab (step 1) or Shift+Tab (step -1) moves to, wrapping at either end. */
export const stepTab = (tab: PaletteTab, step: 1 | -1): PaletteTab =>
  TABS[(TABS.indexOf(tab) + step + TABS.length) % TABS.length];

/** What an empty tab says: a prompt before typing, a "no match" naming the query after. */
export function emptyText(tab: PaletteTab, query: string): { title: string; description?: string } {
  const q = query.trim();
  if (q === "") {
    switch (tab) {
      case "chats":
        return { title: "No chats yet" };
      case "documents":
        return { title: "Type to search your documents" };
      default:
        return { title: "Type to search your chats and documents" };
    }
  }
  switch (tab) {
    case "chats":
      return { title: `No chats match “${q}”` };
    case "documents":
      return { title: `No documents match “${q}”`, description: "Try another word, or ask about it in a chat." };
    case "pages":
      return { title: `No pages match “${q}”` };
    default:
      return { title: `No results for “${q}”`, description: "Try another word, or ask about it in a chat." };
  }
}

/** True when every term starts a word in one of the fields (an empty search matches everything). */
export function matchesEvery(fields: string[], terms: string[]): boolean {
  return terms.every((term) => fields.some((field) => findMatches(field, [term], "prefix").length > 0));
}

export type PalettePage = Pick<NavItem, "id" | "label" | "href" | "icon"> & { keywords: string[]; description: string };

/** What each page is for, shown in the preview beside its row. */
const PAGE_DESCRIPTIONS: Record<string, string> = {
  library: "Browse every document you can read.",
  overview: "How answers are doing, and whether the knowledge base is healthy.",
  "to-fix": "Unanswered questions, bad answers, overdue documents and documents that disagree.",
  sources: "Upload, index and promote documents.",
  people: "Roles, access, invites and View as.",
  evals: "Answer quality on the live model.",
  activity: "Every question and how it ended.",
};

/** Other words a page is found by. */
const PAGE_KEYWORDS: Record<string, string[]> = {
  library: ["documents", "files", "browse"],
  overview: ["dashboard", "home", "health", "metrics"],
  "to-fix": ["unanswered", "requests", "overdue", "outdated", "problems", "conflicts", "disagree"],
  sources: ["upload", "corpus", "generation", "draft", "promote", "connectors"],
  people: ["members", "users", "invite", "roles", "view as"],
  evals: ["evaluations", "quality", "tests"],
  activity: ["audit", "log", "traces", "history"],
};

/** The pages a person can open: Library, then the admin pages for an admin. */
export function palettePages(isAdmin: boolean, sample: boolean): PalettePage[] {
  const pages = [...PRIMARY_NAV.filter((item) => item.href !== "" && item.id !== "new"), ...(isAdmin ? adminNav(sample) : [])];
  return pages.map(({ id, label, href, icon }) => ({
    id,
    label,
    href,
    icon,
    keywords: PAGE_KEYWORDS[id] ?? [],
    description: PAGE_DESCRIPTIONS[id] ?? "",
  }));
}
