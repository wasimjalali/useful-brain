import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { LINKED_PAGE_HEADER, signInPathTo } from "@/lib/auth/return-path";
import type { ChatRetention } from "@/lib/contracts/chat-retention";
import type { RecentChat, ShellResponse, WorkspaceIdentity } from "@/lib/contracts/shell";
import { brainJson } from "@/lib/cf/brain-client";
import { AppError } from "@/lib/rag/app-errors";
import {
  emptyEmbeddingStorageStatus,
  type EmbeddingStorageStatus,
} from "@/lib/rag/storage-records";
import { isRetrievalReady } from "@/lib/rag/workspace-status";
import type { KnowledgeInventory } from "@/lib/store/knowledge-inventory";
import { DEFAULT_WORKSPACE_BRANDING, type WorkspaceBranding } from "@/lib/workspace-branding";

export type ShellData = {
  identity: WorkspaceIdentity | null;
  conversations: RecentChat[];
  embeddingStorageStatus: EmbeddingStorageStatus;
  retrievalMode: KnowledgeInventory["retrievalMode"];
  retrievalReady: boolean;
  workspace: WorkspaceBranding;
  /** Whether this person can add a file to a chat. */
  chatFiles: boolean;
  /** How long this workspace keeps chats after their last message. Null: until they're deleted. */
  keepChats: ChatRetention;
  /** When the newest outcome the person hasn't seen was set, for the dot on Library. */
  unseenOutcomeAt: number | null;
  /** The names of the person's own connected apps. Null while that's off here. */
  connectedApps: string[] | null;
  canInvite: boolean;
  error: string | null;
};

/** Sign-in, which comes back to the page that was asked for. */
export async function redirectToSignIn(): Promise<never> {
  redirect(signInPathTo((await headers()).get(LINKED_PAGE_HEADER)));
}

async function rethrowAuth(error: unknown): Promise<void> {
  if (error instanceof AppError && error.code === "AUTH_REQUIRED") {
    await redirectToSignIn();
  }
}

/**
 * The one Brain call behind the shell: identity, chats, workspace names and (admins only) corpus status.
 * Cached per request, so the layout, its tab title, the admin gate and the home redirect share one sign-in check.
 */
const loadShell = cache((): Promise<ShellResponse> => brainJson<ShellResponse>("/shell"));

/**
 * Who is asking. Redirects to /login when there is no session. Any other
 * failure returns null, which every caller treats as "not allowed".
 */
export const loadIdentity = cache(async (): Promise<WorkspaceIdentity | null> => {
  try {
    return (await loadShell()).identity;
  } catch (error) {
    await rethrowAuth(error);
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

export async function loadHomeDestination(): Promise<"/chat" | "/admin/sources"> {
  let shell: ShellResponse;
  try {
    shell = await loadShell();
  } catch (error) {
    await rethrowAuth(error);
    // Any failure, even an admin's corpus status alone, lands in chat, whose shell shows the load error.
    return "/chat";
  }
  if (!shell.identity.isAdmin) {
    return "/chat";
  }
  if (!shell.corpus) {
    return "/admin/sources";
  }
  return homeDestination({ isAdmin: true, retrievalReady: isRetrievalReady(shell.corpus.embeddingStorageStatus) });
}

/** Everything the shell layout needs, loaded once per full page load (the layout and its tab title share it). */
export const loadShellData = cache(async (): Promise<ShellData> => {
  try {
    const { identity, conversations, workspace, corpus, unseenOutcomeAt, chatFiles, keepChats, connectedApps, canInvite } = await loadShell();
    return {
      identity,
      conversations,
      embeddingStorageStatus: corpus?.embeddingStorageStatus ?? emptyEmbeddingStorageStatus,
      retrievalMode: corpus?.retrievalMode ?? "keyword",
      retrievalReady: corpus ? isRetrievalReady(corpus.embeddingStorageStatus) : true,
      workspace,
      // A Brain from before files doesn't say.
      chatFiles: chatFiles === true,
      keepChats: keepChats ?? null,
      unseenOutcomeAt,
      // Nor does one from before the account menu.
      connectedApps: connectedApps ?? null,
      canInvite: canInvite === true,
      error: null,
    };
  } catch (error) {
    await rethrowAuth(error);
    return {
      identity: null,
      conversations: [],
      embeddingStorageStatus: emptyEmbeddingStorageStatus,
      retrievalMode: "keyword",
      retrievalReady: true,
      // The shell around the load error keeps the product's own name.
      workspace: DEFAULT_WORKSPACE_BRANDING,
      chatFiles: false,
      keepChats: null,
      unseenOutcomeAt: null,
      connectedApps: null,
      canInvite: false,
      error: "Useful Brain could not load the workspace.",
    };
  }
});
