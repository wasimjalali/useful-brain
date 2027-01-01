import { describe, expect, it } from "vitest";

import type { WorkspaceIdentity } from "@/app/actions";
import { connectorsIn, mapAccount, mapAdminSettings } from "@/components/settings/settings-mapper";
import type { BrainConfig } from "@/lib/contracts/brain-config";
import type { PeopleCountResponse } from "@/lib/contracts/people";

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

const ALL: BrainConfig["connectors"] = [
  { id: "uploads", kind: "upload", status: "active" },
  { id: "github", kind: "github", status: "not_connected", connectable: false },
  { id: "support-desk", kind: "action", approval: false, status: "revoked" },
  { id: "google-drive", kind: "google-drive", status: "connected", connectable: true },
  { id: "chat-files", kind: "chat-files", status: "on" },
  { id: "connected-apps", kind: "apps", status: "off" },
];
const COUNTS: PeopleCountResponse = { total: 150, enabledTotal: 148, activeDocuments: 65, uploadedDocuments: 53 };

describe("mapAccount", () => {
  it("calls a member by their department, and an admin an admin", () => {
    expect(mapAccount(member)).toEqual({
      name: "Maya R. Chen",
      email: "maya.chen@brightwell.example",
      role: "Engineering",
      readableDocuments: 34,
    });
    expect(mapAccount({ ...member, department: null }).role).toBe("Member");
    expect(mapAccount({ ...member, isAdmin: true }).role).toBe("Admin");
  });

  it("falls back to the subject when the account has no name", () => {
    const loopback = { ...member, name: null, email: null, subject: "dev@localhost" };
    expect(mapAccount(loopback)).toMatchObject({ name: "dev@localhost", email: "dev@localhost" });
  });
});

describe("mapAdminSettings", () => {
  it("maps what an answer is made with, the counts and the people", () => {
    expect(mapAdminSettings(config, COUNTS)).toEqual({
      connectors: [
        { id: "uploads", status: "active" },
        { id: "support-desk", status: "connected" },
        { id: "github", status: "needs_token", connectable: true },
      ],
      chats: null,
      answers: { model: "@cf/deepseek-ai/deepseek-v4.1-flash-1214", search: "hybrid", passages: 8 },
      documents: { total: 65, uploaded: 53 },
      people: 148,
    });
  });

  it("gives every connector Brain sends a section, in its order", () => {
    const { connectors } = mapAdminSettings({ ...config, connectors: ALL }, COUNTS);
    const ids = (place: "documents" | "features") => connectorsIn(place, connectors).map(({ id }) => id);
    expect(ids("documents")).toEqual(["uploads", "github", "google-drive"]);
    expect(ids("features")).toEqual(["support-desk", "chat-files", "connected-apps"]);
  });

  it("fails loud on a connector it doesn't know instead of dropping it", () => {
    const unknown = [...config.connectors, { id: "tool-send_email", kind: "action" }] as unknown as BrainConfig["connectors"];
    expect(() => mapAdminSettings({ ...config, connectors: unknown }, COUNTS)).toThrow("Settings doesn't know the connector tool-send_email");
  });
});
