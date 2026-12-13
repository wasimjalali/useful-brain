import { cache } from "react";
import { redirect } from "next/navigation";

import type { WorkspaceIdentity } from "@/app/actions";
import { brainJson } from "@/lib/cf/brain-client";
import { AppError } from "@/lib/rag/app-errors";
import type { Conversation } from "@/lib/rag/chat-history";
import {
  emptyEmbeddingStorageStatus,
  type EmbeddingStorageStatus,
} from "@/lib/rag/storage-records";
import { isRetrievalReady } from "@/lib/rag/workspace-status";
import type { KnowledgeInventory } from "@/lib/store/knowledge-inventory";
import { DEFAULT_WORKSPACE_BRANDING, type WorkspaceBranding } from "@/lib/workspace-branding";

export type ShellData = {
  identity: WorkspaceIdentity | null;
  conversations: Array<Pick<Conversation, "id" | "title" | "createdAt" | "updatedAt">>;
  embeddingStorageStatus: EmbeddingStorageStatus;
  retrievalMode: KnowledgeInventory["retrievalMode"];
  retrievalReady: boolean;
  workspace: WorkspaceBranding;
  error: string | null;
};

function rethrowAuth(error: unknown): void {
  if (error instanceof AppError && error.code === "AUTH_REQUIRED") {
    redirect("/login");
  }
}

/**
 * Who is asking. Redirects to /login when there is no session. Any other
 * failure returns null, which every caller treats as "not allowed".
 */
export const loadIdentity = cache(async (): Promise<WorkspaceIdentity | null> => {
  try {
    return await brainJson<WorkspaceIdentity>("/whoami");
  } catch (error) {
    rethrowAuth(error);
    return null;
  }
});

/**
 * The company and product name. Brain serves them before sign-in, so the sign-in and invite pages can show them.
 * Cached per request: the page and its tab title share one call.
 */
export const loadWorkspaceBranding = cache((): Promise<WorkspaceBranding> => brainJson<WorkspaceBranding>("/workspace"));

/** Where `/` sends a signed-in person. */
export function homeDestination(input: {
  isAdmin: boolean;
  retrievalReady: boolean;
}): "/chat" | "/admin/sources" {
  return input.isAdmin && !input.retrievalReady ? "/admin/sources" : "/chat";
}

/**
 * Admins only: the corpus status behind the setup notice and Settings.
 * Members never call Brain `/knowledge`, because it ships the whole inventory.
 */
async function loadCorpusStatus(): Promise<{
  embeddingStorageStatus: EmbeddingStorageStatus;
  retrievalMode: KnowledgeInventory["retrievalMode"];
}> {
  const inventory = await brainJson<KnowledgeInventory>("/knowledge");
  return {
    embeddingStorageStatus: inventory.embeddingStorageStatus,
    retrievalMode: inventory.retrievalMode,
  };
}

export async function loadHomeDestination(): Promise<"/chat" | "/admin/sources"> {
  const identity = await loadIdentity();
  if (!identity?.isAdmin) {
    return "/chat";
  }
  try {
    const { embeddingStorageStatus } = await loadCorpusStatus();
    return homeDestination({
      isAdmin: true,
      retrievalReady: isRetrievalReady(embeddingStorageStatus),
    });
  } catch (error) {
    rethrowAuth(error);
    return "/admin/sources";
  }
}

/** Everything the shell layout needs, loaded once per full page load (the layout and its tab title share it). */
export const loadShellData = cache(async (): Promise<ShellData> => {
  try {
    const [identity, conversations, workspace] = await Promise.all([
      brainJson<WorkspaceIdentity>("/whoami"),
      brainJson<ShellData["conversations"]>("/conversations"),
      loadWorkspaceBranding(),
    ]);
    let corpus: Awaited<ReturnType<typeof loadCorpusStatus>> | null = null;
    if (identity.isAdmin) {
      corpus = await loadCorpusStatus();
    }
    return {
      identity,
      conversations,
      embeddingStorageStatus: corpus?.embeddingStorageStatus ?? emptyEmbeddingStorageStatus,
      retrievalMode: corpus?.retrievalMode ?? "keyword",
      retrievalReady: corpus ? isRetrievalReady(corpus.embeddingStorageStatus) : true,
      workspace,
      error: null,
    };
  } catch (error) {
    rethrowAuth(error);
    return {
      identity: null,
      conversations: [],
      embeddingStorageStatus: emptyEmbeddingStorageStatus,
      retrievalMode: "keyword",
      retrievalReady: true,
      // The shell around the load error keeps the product's own name.
      workspace: DEFAULT_WORKSPACE_BRANDING,
      error: "Useful Brain could not load the workspace.",
    };
  }
});
