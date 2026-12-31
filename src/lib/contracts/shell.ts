import type { Conversation } from "../rag/chat-history";
import type { EmbeddingStorageStatus } from "../rag/storage-records";
import type { ChatRetention } from "./chat-retention";
import type { WorkspaceBranding } from "../workspace-branding";

/** Who is asking, as Brain `/whoami` and `/shell` report it. */
export type WorkspaceIdentity = {
  id: string;
  kind: "user" | "service_token";
  subject?: string;
  /** Session accounts only; null for loopback and service tokens. */
  name?: string | null;
  email?: string | null;
  roles: string[];
  departments: string[];
  isAdmin: boolean;
  department: string | null;
  readableDocumentCount: number;
};

/** A chat in the rail. `runningRequestId` is there only while its newest turn is still being answered. */
export type RecentChat = Pick<Conversation, "id" | "title" | "createdAt" | "updatedAt"> & { runningRequestId?: string };

/** The corpus state behind the admin setup notice: never the inventory itself. */
export type CorpusStatus = {
  embeddingStorageStatus: EmbeddingStorageStatus;
  retrievalMode: "hybrid" | "keyword";
};

/**
 * `GET /shell`: everything the app shell needs in one Brain call, so a page load pays for one sign-in check
 * instead of one per piece. `corpus` is for admins only and null for everyone else.
 */
export type ShellResponse = {
  identity: WorkspaceIdentity;
  conversations: RecentChat[];
  workspace: WorkspaceBranding;
  corpus: CorpusStatus | null;
  /** Whether this person can add a file to a chat: an admin has it on, and this environment can read files (decision 0028). */
  chatFiles: boolean;
  /** How long this workspace keeps chats after their last message. Null: until they're deleted. */
  keepChats: ChatRetention;
  /** When the person's newest unseen request outcome was set: the dot on Library. Null when there's none. */
  unseenOutcomeAt: number | null;
  /** The names of the person's own connected apps, for the account menu. Null while an admin has it off, or where it can't run. */
  connectedApps: string[] | null;
  /** Whether this person can invite people: an admin, but not on the public demo. */
  canInvite: boolean;
};
