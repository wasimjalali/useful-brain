import type { ChatRetention } from "./chat-retention";
import type { WorkspaceNames } from "../workspace-branding";
import type { UploadReaders } from "./sources";

/** The kinds of change Activity filters by, each the audit actions that start with one of these words. */
export const CHANGE_KIND_ACTIONS = {
  documents: ["document", "draft", "generation", "document_request", "upload", "question", "conflict"],
  people: ["person", "invite"],
  settings: ["workspace", "connector", "github", "drive"],
} as const;

export type ChangeKind = keyof typeof CHANGE_KIND_ACTIONS;

export const CHANGE_KINDS = Object.keys(CHANGE_KIND_ACTIONS) as ChangeKind[];

export const CHANGES_PAGE_SIZE = 50;
/** The most document names one entry carries; the rest are only counted. */
export const CHANGE_NAMES_MAX = 3;

/** Documents an entry is about: how many, and the titles this admin can read (at most CHANGE_NAMES_MAX). */
export type ChangedDocuments = { total: number; names: string[] };

/** What a draft held, when that's known. */
export type DraftContents = ChangedDocuments & { added: number; changed: number; removed: number };

/** What an entry's sentence needs beyond who, what and whom. Each action fills only its own fields. */
export type ChangeDetails = {
  role?: "admin" | "member";
  access?: { roles: string[]; departments: string[] };
  /** The new readers, left out when the change kept them. */
  readers?: UploadReaders;
  /** The change set the document's dates. */
  dates?: true;
  files?: ChangedDocuments;
  draft?: DraftContents;
  /** The Drive folder a draft came from. */
  folder?: string;
  requests?: number;
  outcome?: "answered" | "declined";
  /** Only the names that changed. */
  workspace?: Partial<WorkspaceNames>;
  /** How long chats are kept from now on. Null: until they're deleted. */
  keepChats?: ChatRetention;
  /** Only what an edit changed. */
  github?: { repository?: string; branch?: string; pathPrefix?: string };
};

export type AdminChange = {
  id: string;
  at: number;
  /** The admin's name; null when their account is gone. */
  actor: string | null;
  /** The audit action, e.g. "person.role". One the app doesn't know yet can appear. */
  action: string;
  /** Whom or what it was about, or null when it's gone or this admin can't read it. */
  target: string | null;
  details: ChangeDetails;
};

export type ChangePerson = { id: string; name: string };

/** `GET /admin/changes?kind=&person=&cursor=` (admin only), newest first. */
export type AdminChangesResponse = {
  changes: AdminChange[];
  /** Everyone in the log, as the one who made a change or the one it was about, whatever the filters. */
  people: ChangePerson[];
  nextCursor: string | null;
};
