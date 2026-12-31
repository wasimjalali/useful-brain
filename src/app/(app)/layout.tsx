import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";

import { loadShellData } from "@/app/shell-data";
import { AnsweringSeed } from "@/components/shell/answering-seed";
import { AppShell } from "@/components/shell/app-shell";
import { ShellSkeleton } from "@/components/shell/shell-skeleton";
import { WorkspaceLoadError } from "@/components/shell/workspace-load-error";

export const dynamic = "force-dynamic";

/** The tab shows the workspace's own product name, as Settings saved it. */
export async function generateMetadata(): Promise<Metadata> {
  return { title: (await loadShellData()).workspace.productName };
}

/** How long the first bytes wait for the shell's data before the skeleton goes out instead. */
const SHELL_WAIT_MS = 300;

/**
 * The first bytes wait briefly for the shell's data, which usually takes well
 * under 100 ms. React holds streamed content back for 300 ms once a fallback
 * has painted, so a skeleton shown for a moment would delay the real shell.
 * When the data is slower than that, the skeleton goes out and the shell
 * streams in over it.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  await Promise.race([loadShellData(), new Promise((resolve) => setTimeout(resolve, SHELL_WAIT_MS))]);
  return (
    <Suspense fallback={<ShellSkeleton />}>
      <LoadedShell>{children}</LoadedShell>
    </Suspense>
  );
}

async function LoadedShell({ children }: { children: ReactNode }) {
  const data = await loadShellData();
  return (
    <>
      {/* Next takes its own title away while a page switch or refresh streams the next one. This one stays meanwhile. */}
      <title>{data.workspace.productName}</title>
      <AppShell
        canInvite={data.canInvite}
        chatFiles={data.chatFiles}
        connectedApps={data.connectedApps}
        embeddingStorageStatus={data.embeddingStorageStatus}
        identity={data.identity}
        initialConversations={data.conversations}
        keepChats={data.keepChats}
        retrievalMode={data.retrievalMode}
        retrievalReady={data.retrievalReady}
        unseenOutcomeAt={data.unseenOutcomeAt}
        workspace={data.workspace}
      >
        {data.error ? <WorkspaceLoadError message={data.error} /> : children}
      </AppShell>
      <AnsweringSeed conversations={data.conversations} />
    </>
  );
}
