import type { BrainConfig, BrainConfigConnector } from "@/lib/contracts/brain-config";

/** A person's own sections, then an admin's, in the sidebar's order. `version` is the number at its foot. */
export type SettingsSection = "look" | "account" | "apps" | "names" | "documents" | "features" | "keep-chats" | "version";

/** The connectors with a view of their own in Settings, Documents. */
export const CONNECTOR_PANELS = ["github", "google-drive"] as const;
export type ConnectorPanel = (typeof CONNECTOR_PANELS)[number];

export function isConnectorPanel(value: string | null | undefined): value is ConnectorPanel {
  return CONNECTOR_PANELS.some((panel) => panel === value);
}

export type SettingsAccount = {
  name: string;
  email: string;
  /** "Admin", or a member's department. */
  role: string;
  /** Documents the principal can read. */
  readableDocuments: number;
};

export type PasswordChange = { currentPassword: string; newPassword: string };

/** One of Brain's `/config` rows, as Settings changes it. */
export type SettingsConnector = {
  id: BrainConfigConnector["id"];
  /** `revoked`: an admin turned it off, so approving one of its actions turns the action down. */
  status: BrainConfigConnector["status"];
  /** True only when Brain wires a connect flow for it. */
  connectable?: boolean;
};

/** What only an admin's sections show. */
export type AdminSettings = {
  connectors: SettingsConnector[];
  /** How long chats are kept. Null where that can't be chosen: the demo. */
  chats: BrainConfig["chats"];
  /** How an answer is made. */
  answers: { model: string; search: BrainConfig["retrieval"]["mode"]; passages: number };
  documents: {
    /** The live documents: the shared ones and the admin's own private ones. */
    total: number;
    /** Those no connector synced. Other people's private ones count here too, so it can be more than the total. */
    uploaded: number;
  };
  /** People who can sign in: who "Everyone" is when files are uploaded. */
  people: number;
};
