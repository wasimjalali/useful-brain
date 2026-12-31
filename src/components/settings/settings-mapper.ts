import type { WorkspaceIdentity } from "@/app/actions";
import type { BrainConfig, BrainConfigConnector } from "@/lib/contracts/brain-config";
import { CHAT_FILE_LIFETIME_MS, CHAT_FILES_NAME, CHAT_FILES_PER_DAY } from "@/lib/contracts/chat-files";
import { CONNECTED_APPS_NAME } from "@/lib/contracts/connected-apps";
import type {
  SettingsAccount,
  SettingsConnector,
  SettingsModelConfig,
} from "@/lib/contracts/settings-view";
import { departmentLabel } from "@/lib/labels";
import { shortGenerationId } from "@/lib/labels";

/** `totalDocuments` is applied only for admins, so a member never carries it. */
export function mapAccount(identity: WorkspaceIdentity, totalDocuments?: number): SettingsAccount {
  const subject = identity.subject ?? identity.id;
  return {
    name: identity.name ?? subject,
    email: identity.email ?? subject,
    role: identity.isAdmin ? "Admin" : "Member",
    department: identity.department ? departmentLabel(identity.department) : "None",
    readableDocuments: identity.readableDocumentCount,
    ...(identity.isAdmin && totalDocuments !== undefined ? { totalDocuments } : {}),
  };
}

/** One Settings row per `/config` connector. An id this build doesn't know throws instead of vanishing from the list. */
function mapConnector(connector: BrainConfigConnector, uploadedDocuments: number): SettingsConnector {
  switch (connector.id) {
    case "uploads":
      return {
        id: connector.id,
        name: "Uploads",
        description: `Add files in Sources · ${uploadedDocuments} ${uploadedDocuments === 1 ? "document" : "documents"}`,
        status: connector.status,
      };
    case "support-desk":
      return {
        id: connector.id,
        name: "Support desk",
        description: connector.approval ? "Creates tickets, each one needs your approval" : "Creates tickets",
        status: connector.status,
      };
    case "github":
      return {
        id: connector.id,
        name: "GitHub",
        description: "Bring in files from a repository. They go live once you promote them in Sources.",
        status: connector.status,
        connectable: connector.connectable,
      };
    case "google-drive":
      return {
        id: connector.id,
        name: "Google Drive",
        description: "Keep documents from shared folders up to date",
        status: connector.status,
        connectable: connector.connectable,
      };
    case "chat-files":
      return {
        id: connector.id,
        name: CHAT_FILES_NAME,
        description: `People can ask about a file of their own. Only they can see it, for up to ${CHAT_FILE_LIFETIME_MS / 3_600_000} hours. Each person can add ${CHAT_FILES_PER_DAY} a day.`,
        status: connector.status,
      };
    case "connected-apps":
      return {
        id: connector.id,
        name: CONNECTED_APPS_NAME,
        description: "People connect their own account and read only what they can read here. The text of documents they open goes to that app's company.",
        status: connector.status,
      };
    default:
      throw new Error(`Settings doesn't know the connector ${String((connector as { id: unknown }).id)}`);
  }
}

export function mapAdminSettings(
  config: BrainConfig,
  uploadedDocuments: number,
): { config: SettingsModelConfig; connectors: SettingsConnector[]; chats: BrainConfig["chats"] } {
  return {
    config: {
      answerModel: config.models.answer,
      embeddingModel: config.models.embedding,
      rerankerModel: config.models.reranker,
      retrieval: config.retrieval.mode === "hybrid" ? "Hybrid, keyword and vector" : "Keyword",
      passagesPerAnswer: config.retrieval.passages,
      rerankFloor: config.retrieval.rerankFloor,
      activeGeneration: config.activeGenerationId ? shortGenerationId(config.activeGenerationId) : "None",
      configVersion: config.retrieval.configVersion,
    },
    connectors: config.connectors.map((connector) => mapConnector(connector, uploadedDocuments)),
    chats: config.chats,
  };
}
