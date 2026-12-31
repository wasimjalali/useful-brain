import type { CHAT_FILES_ID } from "./chat-files";
import type { ChatRetentionView } from "./chat-retention";
import type { CONNECTED_APPS_ID } from "./connected-apps";

/** The connector state row `create_ticket` writes through: Settings' Support desk. */
export const SUPPORT_DESK_CONNECTOR_ID = "support-desk";

/**
 * One connector row of `GET /config`. Brain sends exactly the rows Settings shows, and Settings fails loud on an id
 * it doesn't know, so the two can't drift apart quietly.
 */
export type BrainConfigConnector =
  | { id: "uploads"; kind: "upload"; status: "active" }
  | {
      id: typeof SUPPORT_DESK_CONNECTOR_ID;
      kind: "action";
      /** Each ticket waits for a person's approval. */
      approval: boolean;
      /** `revoked` while its live connector state isn't active: every approval and resume through it is refused. */
      status: "connected" | "revoked" | "not_connected";
    }
  | { id: "github"; kind: "github"; status: "connected" | "needs_token" | "not_connected"; connectable: boolean }
  /** `connected` while at least one Drive folder is connected or paused. */
  | { id: "google-drive"; kind: "google-drive"; status: "connected" | "not_connected"; connectable: boolean }
  /** People's own files in their chats. Sent only where files can be read. */
  | { id: typeof CHAT_FILES_ID; kind: "chat-files"; status: "on" | "off" }
  /** Claude and ChatGPT, for the whole workspace. Sent only where they can run. */
  | { id: typeof CONNECTED_APPS_ID; kind: "apps"; status: "on" | "off" };

/** Brain `GET /config` (admin only): the live model stack, retrieval profile, generation and connectors. */
export type BrainConfig = {
  models: { answer: string; embedding: string; reranker: string };
  retrieval: {
    mode: "hybrid" | "keyword";
    passages: number;
    rerankFloor: number;
    /** The recorded configuration version retrieval runs under (`fingerprintId`). */
    configVersion: string;
  };
  activeGenerationId: string | null;
  connectors: BrainConfigConnector[];
  /** How long chats are kept. Null in the demo, which keeps none for more than a day. */
  chats: ChatRetentionView | null;
};
