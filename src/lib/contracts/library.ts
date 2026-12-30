/** Wire contracts for the Library reader, Library list and global search. */

export type DocumentReaders = {
  kind: "everyone" | "departments" | "roles" | "private";
  /** Department or role names. Empty for everyone and private (never a user id). */
  names: string[];
};

/** A document's two dates, each a YYYY-MM-DD calendar date or null when none is set. */
export type DocumentDates = {
  /** The day it takes effect. */
  effectiveDate: string | null;
  /** The day it's due for review. Past it, the document is overdue. */
  reviewBy: string | null;
};

export type LibraryDocument = {
  id: string;
  title: string;
  department: string | null;
  readers: DocumentReaders;
  headings: string[];
} & DocumentDates;

export type LibraryResponse = { documents: LibraryDocument[] };

export type DocumentSection = { heading: string; text: string };

/** Offsets are character positions inside `sections[section].text`. */
export type DocumentSpan = {
  section: number;
  start: number;
  end: number;
  citation: string;
  active: boolean;
};

export type DocumentResponse = {
  id: string;
  title: string;
  version: string | null;
  /** The live version's dates. */
  effectiveDate: DocumentDates["effectiveDate"];
  reviewBy: DocumentDates["reviewBy"];
  ownerDepartment: string | null;
  /** The file the document was indexed from, without its folders. */
  fileName: string;
  readers: DocumentReaders;
  sections: DocumentSection[];
  /** The file it was indexed from is stored, so /documents/<id>/original serves it. A seeded document has none. */
  hasOriginal: boolean;
  /** How many chunks the live version is indexed as. Sent to admins only. */
  chunkCount?: number;
  /** Present only when the message cited this document and the body is exact. */
  spans?: DocumentSpan[];
  /**
   * The dates of the version the message cited, from the generation it was answered on. Present only when the message
   * cited this document and the caller may still read that version.
   */
  citedDates?: DocumentDates;
};

/** [start, end) character ranges over the text they come with. */
export type MatchRange = [number, number];

/** Text with the matched words' ranges, so the client marks them without parsing markup. */
export type MarkedText = { text: string; matches: MatchRange[] };

/** A one-line excerpt around the first match. */
export type SearchSnippet = MarkedText;

export type ChatSearchHit = {
  id: string;
  title: string;
  titleMatches: MatchRange[];
  /** From the chat's message that matches the most words; null when only the title matched. */
  snippet: SearchSnippet | null;
  /** Its newest answer was a refusal, so it ranks under the chats that got one. */
  refused?: boolean;
};

export type DocumentSearchHit = {
  id: string;
  title: string;
  department: string | null;
  titleMatches: MatchRange[];
  /** The heading of the section the snippet comes from; null for text before the first heading. */
  section: string | null;
  /** From the best matching passage of the body. */
  snippet: SearchSnippet | null;
  /** That passage whole, as its Markdown source, for the preview: moving between results then asks for nothing more. */
  passage: MarkedText | null;
};

/** A readable document whose title, headings or body hold every searched word: why the Library lists it. */
export type LibraryMatch = {
  id: string;
  /** The heading to open at; null for the top. */
  section: string | null;
  snippet: SearchSnippet | null;
};

export type LibraryMatchesResponse = { documents: LibraryMatch[] };

/** The longest search query /api/search accepts; the palette's field stops there too. */
export const SEARCH_QUERY_MAX = 200;

export type SearchResponse = {
  chats: ChatSearchHit[];
  documents: DocumentSearchHit[];
  /** Set when the words as typed found nothing: the corrected words these results are for. */
  correctedQuery?: string;
  /** Set when they found something and one looks like a typo: what to offer. The results are for the words as typed. */
  suggestedQuery?: string;
};
