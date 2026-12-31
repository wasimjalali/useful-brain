import type { BrainConfigConnector } from "@/lib/contracts/brain-config";

export type SettingsSection = "general" | "account" | "workspace" | "connectors" | "model";

export type SettingsAccount = {
  name: string;
  email: string;
  role: string;
  department: string;
  /** Documents the principal can read. */
  readableDocuments: number;
  /** Corpus total. Pass only for admins (plan D1); members never see it. */
  totalDocuments?: number;
};

export type PasswordChange = { currentPassword: string; newPassword: string };

export type SettingsModelConfig = {
  answerModel: string;
  embeddingModel: string;
  rerankerModel: string;
  retrieval: string;
  passagesPerAnswer: number;
  rerankFloor: number;
  activeGeneration: string;
  /** The recorded retrieval configuration version, shown whole. */
  configVersion: string;
};

export type SettingsConnector = {
  id: BrainConfigConnector["id"];
  name: string;
  description: string;
  /** `revoked`: an admin turned it off, so approving one of its actions turns the action down. */
  status: "active" | "connected" | "needs_token" | "not_connected" | "revoked" | "on" | "off";
  /** True only when Brain wires a connect flow for it. Other rows show their status and no button. */
  connectable?: boolean;
};
