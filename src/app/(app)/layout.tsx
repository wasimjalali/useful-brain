import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";

import { deleteConversationAction } from "@/app/actions";
import { loadShellData } from "@/app/shell-data";
import { AppShell } from "@/components/shell/app-shell";
import { ShellSkeleton } from "@/components/shell/shell-skeleton";
import { WorkspaceLoadError } from "@/components/shell/workspace-load-error";

export const dynamic = "force-dynamic";

/** The tab shows the workspace's own product name, as Settings saved it. */
export async function generateMetadata(): Promise<Metadata> {
  return { title: (await loadShellData()).workspace.productName };
}

/**
 * The shell paints first: its skeleton goes out with the first bytes while
 * the identity and chat list load, then the real shell streams in over it.
 */
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<ShellSkeleton />}>
      <LoadedShell>{children}</LoadedShell>
    </Suspense>
  );
}

async function LoadedShell({ children }: { children: ReactNode }) {
  const data = await loadShellData();
  return (
    <AppShell
      deleteConversationAction={deleteConversationAction}
      embeddingStorageStatus={data.embeddingStorageStatus}
      identity={data.identity}
      initialConversations={data.conversations}
      retrievalMode={data.retrievalMode}
      retrievalReady={data.retrievalReady}
      workspace={data.workspace}
    >
      {data.error ? <WorkspaceLoadError message={data.error} /> : children}
    </AppShell>
  );
}
