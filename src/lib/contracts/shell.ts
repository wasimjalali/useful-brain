import type { Conversation } from "../rag/chat-history";
import type { EmbeddingStorageStatus } from "../rag/storage-records";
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
  conversations: Array<Pick<Conversation, "id" | "title" | "createdAt" | "updatedAt">>;
  workspace: WorkspaceBranding;
  corpus: CorpusStatus | null;
  /** When the person's newest unseen request outcome was set: the dot on Library. Null when there's none. */
  unseenOutcomeAt: number | null;
};
