/** View models for the Library page body and the search dialog. */
import type { MarkedText, MatchRange, SearchSnippet } from "./library";

export type LibraryRowView = {
  id: string;
  title: string;
  /** Already formatted, e.g. "Everyone" or "Support, Engineering". */
  readers: string;
  /** Already formatted, e.g. "9 Jan 2026" or "Not set". */
  effective: string;
  /** Set on a row found only by what's inside the document: the section or passage that says why. */
  why?: string;
};

export type LibraryChipView = { label: string; count: number };

export type SearchChatRowView = {
  id: string;
  title: string;
  titleMatches: MatchRange[];
  /** Already formatted relative date, e.g. "2d". */
  dateLabel: string;
  /** The matching message, when the words were found in one. */
  snippet: SearchSnippet | null;
};

export type SearchDocumentRowView = {
  id: string;
  title: string;
  titleMatches: MatchRange[];
  department: string;
  /** The heading of the section the snippet comes from. */
  section: string | null;
  snippet: SearchSnippet | null;
  /** The passage the snippet comes from, whole, for the preview. */
  passage: MarkedText | null;
};
