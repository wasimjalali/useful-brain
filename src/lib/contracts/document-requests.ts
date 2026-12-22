export const DOCUMENT_REQUEST_MIN_CHARS = 3;
export const DOCUMENT_REQUEST_MAX_CHARS = 300;
/** The longest wording a request keeps: a chat question's own limit. */
export const REQUEST_WORDING_MAX_CHARS = 2000;

/** POST /document-requests: a free-text ask from the Library no-match state. */
export type DocumentRequestBody = { question: string };
export type DocumentRequestResponse = { requested: true };

export const REQUEST_OUTCOMES = ["answered", "declined"] as const;
export type RequestOutcome = (typeof REQUEST_OUTCOMES)[number];

/** One of the caller's own requests, in their own words. */
export type OwnRequest = {
  id: string;
  question: string;
  status: "open" | RequestOutcome;
  createdAt: number;
  resolvedAt: number | null;
  /** Resolved, and Your requests hasn't shown it yet. */
  unseen: boolean;
  /**
   * The chat it was asked in, when another question came before it there: "And for Dublin?" only makes sense in that
   * chat. Null for a first question, a Library request and a deleted chat.
   */
  followUpIn: string | null;
};

/** GET /document-requests: the caller's own requests only, the latest news first. */
export type OwnRequestsResponse = { requests: OwnRequest[] };

/** POST /document-requests/seen: every outcome up to this `resolvedAt` was on screen. */
export type OutcomesSeenBody = { through: number };

/** The most open requests Overview reads at once, and so the most one resolve can name. */
export const OPEN_REQUESTS_MAX = 500;

/** Open requests for the same question, one per person. */
export type OpenRequestGroup = {
  /** Exactly the requests on screen: what a resolve names. */
  ids: string[];
  /** Each different wording, the newest first. */
  wordings: string[];
  /** What was asked just before it in each chat, the newest first: what a follow-up like "And for Dublin?" is about. */
  askedAfter: string[];
  lastAskedAt: number;
};

/** GET /admin/document-requests */
export type OpenRequestsResponse = {
  generatedAt: number;
  groups: OpenRequestGroup[];
  /** A draft is waiting: its documents aren't live yet. */
  draftOpen: boolean;
  /** False in the public demo, where nothing shared can change. */
  canResolve: boolean;
};

/** POST /admin/document-requests/resolve */
export type ResolveRequestsBody = { ids: string[]; outcome: RequestOutcome };
/** How many were still open. 0: someone else resolved them first. */
export type ResolveRequestsResponse = { resolved: number };
