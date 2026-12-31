import { describe, expect, it } from "vitest";

import type { WorkspaceIdentity } from "@/app/actions";
import { mapAccount, mapAdminSettings } from "@/components/settings/settings-mapper";
import type { BrainConfig } from "@/lib/contracts/brain-config";

const member: WorkspaceIdentity = {
  id: "u1",
  kind: "user",
  subject: "maya.chen@brightwell.example",
  name: "Maya R. Chen",
  email: "maya.chen@brightwell.example",
  roles: ["standard"],
  departments: ["engineering"],
  isAdmin: false,
  department: "engineering",
  readableDocumentCount: 34,
};

const config: BrainConfig = {
  models: {
    answer: "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
    embedding: "@cf/baai/bge-m3",
    reranker: "@cf/baai/bge-reranker-base",
  },
  retrieval: { mode: "hybrid", passages: 8, rerankFloor: 0.05, configVersion: "real-stack|300/30|top8" },
  activeGenerationId: "g-c305cf57-9f37-4620-a847-1cefae894469",
  connectors: [
    { id: "uploads", kind: "upload", status: "active" },
    { id: "support-desk", kind: "action", approval: true, status: "connected" },
    { id: "github", kind: "github", status: "needs_token", connectable: true },
  ],
  chats: null,
};

describe("mapAccount", () => {
  it("never carries a total for a member", () => {
    const account = mapAccount(member, 62);
    expect(account).toMatchObject({
      name: "Maya R. Chen",
      email: "maya.chen@brightwell.example",
      role: "Member",
      department: "Engineering",
      readableDocuments: 34,
    });
    expect(account.totalDocuments).toBeUndefined();
  });

  it("falls back to the subject when the account has no name", () => {
    const loopback = { ...member, name: null, email: null, subject: "dev@localhost" };
    expect(mapAccount(loopback)).toMatchObject({ name: "dev@localhost", email: "dev@localhost" });
  });

  it("carries the total for an admin", () => {
    const admin = { ...member, isAdmin: true };
    expect(mapAccount(admin, 62)).toMatchObject({ role: "Admin", totalDocuments: 62 });
  });
});

describe("mapAdminSettings", () => {
  it("maps live config and connectors", () => {
    const { config: mapped, connectors } = mapAdminSettings(config, 65);
    expect(mapped).toEqual({
      answerModel: "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
      embeddingModel: "@cf/baai/bge-m3",
      rerankerModel: "@cf/baai/bge-reranker-base",
      retrieval: "Hybrid, keyword and vector",
      passagesPerAnswer: 8,
      rerankFloor: 0.05,
      activeGeneration: "g-c305cf57",
      configVersion: "real-stack|300/30|top8",
    });
    expect(connectors.map((c) => [c.name, c.status, c.description])).toEqual([
      ["Uploads", "active", "Add files in Sources · 65 documents"],
      ["Support desk", "connected", "Creates tickets, each one needs your approval"],
      ["GitHub", "needs_token", "Bring in files from a repository. They go live once you promote them in Sources."],
    ]);
    expect(connectors[2].connectable).toBe(true);
  });

  it("renders every connector Brain sends, in its order, with its own status", () => {
    const demo: BrainConfig["connectors"] = [
      { id: "github", kind: "github", status: "not_connected", connectable: false },
      { id: "support-desk", kind: "action", approval: false, status: "revoked" },
      { id: "google-drive", kind: "google-drive", status: "connected", connectable: true },
      { id: "chat-files", kind: "chat-files", status: "on" },
      { id: "connected-apps", kind: "apps", status: "off" },
    ];
    expect(mapAdminSettings({ ...config, connectors: demo }, 1).connectors).toEqual([
      { id: "github", name: "GitHub", description: "Bring in files from a repository. They go live once you promote them in Sources.", status: "not_connected", connectable: false },
      { id: "support-desk", name: "Support desk", description: "Creates tickets", status: "revoked" },
      {
        id: "google-drive",
        name: "Google Drive",
        description: "Keep documents from shared folders up to date",
        status: "connected",
        connectable: true,
      },
      {
        id: "chat-files",
        name: "Files in chats",
        description: "People can ask about a file of their own. Only they can see it, for up to 24 hours. Each person can add 20 a day.",
        status: "on",
      },
      {
        id: "connected-apps",
        name: "Claude and ChatGPT",
        description: "People connect their own account and read only what they can read here. The text of documents they open goes to that app's company.",
        status: "off",
      },
    ]);
  });

  it("fails loud on a connector it doesn't know instead of dropping it", () => {
    const unknown = [...config.connectors, { id: "tool-send_email", kind: "action" }] as unknown as BrainConfig["connectors"];
    expect(() => mapAdminSettings({ ...config, connectors: unknown }, 1)).toThrow("Settings doesn't know the connector tool-send_email");
  });

  it("says document, not documents, for a single upload", () => {
    const { connectors } = mapAdminSettings(config, 1);
    expect(connectors[0].description).toBe("Add files in Sources · 1 document");
  });

  it("shows keyword retrieval and no generation honestly", () => {
    const { config: mapped } = mapAdminSettings(
      { ...config, retrieval: { ...config.retrieval, mode: "keyword" }, activeGenerationId: null },
      0,
    );
    expect(mapped.retrieval).toBe("Keyword");
    expect(mapped.activeGeneration).toBe("None");
  });
});
