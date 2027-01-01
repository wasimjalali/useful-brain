import type { WorkspaceIdentity } from "@/app/actions";
import type { BrainConfig, BrainConfigConnector } from "@/lib/contracts/brain-config";
import type { PeopleCountResponse } from "@/lib/contracts/people";
import type { AdminSettings, SettingsAccount, SettingsConnector } from "@/lib/contracts/settings-view";
import { departmentLabel } from "@/lib/labels";

export function mapAccount(identity: WorkspaceIdentity): SettingsAccount {
  const subject = identity.subject ?? identity.id;
  return {
    name: identity.name ?? subject,
    email: identity.email ?? subject,
    role: identity.isAdmin ? "Admin" : identity.department ? departmentLabel(identity.department) : "Member",
    readableDocuments: identity.readableDocumentCount,
  };
}

/** Where each `/config` row shows. A new one has to be placed here, so none can go missing. */
const PLACE: Record<BrainConfigConnector["id"], "documents" | "features"> = {
  uploads: "documents",
  github: "documents",
  "google-drive": "documents",
  "chat-files": "features",
  "connected-apps": "features",
  "support-desk": "features",
};

export const connectorsIn = (place: "documents" | "features", connectors: SettingsConnector[]): SettingsConnector[] =>
  connectors.filter(({ id }) => PLACE[id] === place);

/** An id this build doesn't know throws instead of vanishing from Settings. */
function mapConnector(connector: BrainConfigConnector): SettingsConnector {
  if (!Object.hasOwn(PLACE, connector.id)) {
    throw new Error(`Settings doesn't know the connector ${String((connector as { id: unknown }).id)}`);
  }
  return {
    id: connector.id,
    status: connector.status,
    ...("connectable" in connector ? { connectable: connector.connectable } : {}),
  };
}

export function mapAdminSettings(config: BrainConfig, counts: PeopleCountResponse): AdminSettings {
  return {
    connectors: config.connectors.map(mapConnector),
    chats: config.chats,
    answers: { model: config.models.answer, search: config.retrieval.mode, passages: config.retrieval.passages },
    documents: { total: counts.activeDocuments, uploaded: counts.uploadedDocuments },
    people: counts.enabledTotal,
  };
}
