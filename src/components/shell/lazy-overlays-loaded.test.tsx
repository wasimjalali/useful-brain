import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { actionSuccess } from "@/lib/rag/app-errors";
import { emptyEmbeddingStorageStatus } from "@/lib/rag/storage-records";
import { SAMPLE_WORKSPACE_BRANDING } from "@/lib/workspace-branding";

// A file of its own: it needs both overlays' lazy loaders never to have run, which the other overlay tests change.
const nav = vi.hoisted(() => ({ search: "settings=1" }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useSearchParams: () => new URLSearchParams(nav.search),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useParams: () => ({}),
}));

// The app router's next/dynamic (React.lazy), as Next aliases it for app/ code.
vi.mock("next/dynamic", () => import("next/dist/api/app-dynamic"));

vi.mock("@/lib/theme", () => ({ useTheme: () => ({ choice: "system", resolved: "light", setChoice: vi.fn() }) }));

import { AppShell } from "./app-shell";
import { prefetchSettings } from "./lazy-overlays";
import { member } from "./test-support";

describe("an overlay whose code a prefetch already fetched", () => {
  it("opens as the real overlay in the first render, with no loading window", async () => {
    vi.spyOn(window.history, "replaceState").mockImplementation(() => {});
    await prefetchSettings();

    render(
      <AppShell
        canInvite={false}
        connectedApps={null}
        deleteConversation={async () => actionSuccess(null)}
        embeddingStorageStatus={emptyEmbeddingStorageStatus}
        identity={member}
        initialConversations={[]}
        retrievalMode="keyword"
        retrievalReady
        workspace={SAMPLE_WORKSPACE_BRANDING}
      >
        <p>Page</p>
      </AppShell>,
    );

    // No await: React.lazy would suspend on its first render here, even with the module cached, and show "Loading".
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    expect(dialog).not.toHaveTextContent("Loading");
    expect(screen.getByRole("button", { name: "Close settings" })).toBeInTheDocument();
  });
});
