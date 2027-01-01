import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A company's own install on its first day: production, no names saved, no documents, no connector keys. Every page is
 * the real one over Brain's own empty answers, and none may say a word of Brightwell, our made-up company.
 */
const platform = vi.hoisted(() => ({
  brain: vi.fn<(request: Request) => Promise<Response>>(),
  url: new URL("https://brain.acme.test/"),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/script", () => ({ default: () => null }));
vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: async () => ({
    env: { RUNTIME_ENV: "production", IDENTITY_MODE: "session", BRAIN: { fetch: platform.brain } },
  }),
}));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  usePathname: () => platform.url.pathname,
  useSearchParams: () => platform.url.searchParams,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
}));

import manifest from "../../content/brightwell/manifest.json";
import ActivityPage from "@/app/(app)/admin/activity/page";
import EvalsPage from "@/app/(app)/admin/evals/page";
import OverviewPage from "@/app/(app)/admin/overview/page";
import PeoplePage from "@/app/(app)/admin/people/page";
import SourcesPage from "@/app/(app)/admin/sources/page";
import ToFixPage from "@/app/(app)/admin/to-fix/page";
import ChatPage from "@/app/(app)/chat/page";
import { generateMetadata as appMetadata } from "@/app/(app)/layout";
import LibraryPage from "@/app/(app)/library/page";
import InvitePage, { generateMetadata as inviteMetadata } from "@/app/invite/[token]/page";
import LoginPage, { generateMetadata as loginMetadata } from "@/app/login/page";
import ConnectAppPage from "@/app/oauth/authorize/page";
import OpenPage from "@/app/open/page";
import ResetPage, { generateMetadata as resetMetadata } from "@/app/reset/[token]/page";
import { loadShellData } from "@/app/shell-data";
import { AppShell } from "@/components/shell/app-shell";
import { prefetchSearch, prefetchSettings } from "@/components/shell/lazy-overlays";
import { admin, clearViewport, member, setViewport } from "@/components/shell/test-support";
import { ACTIVITY_FEEDBACK, ACTIVITY_OUTCOMES, type OverviewTotals } from "@/lib/contracts/admin-metrics";
import type { BrainConfig } from "@/lib/contracts/brain-config";
import { emptyEmbeddingStorageStatus } from "@/lib/rag/storage-records";
import { CURATED_SUGGESTIONS } from "@/lib/store/suggestions";
import { DEFAULT_WORKSPACE_BRANDING } from "@/lib/workspace-branding";

/** Our made-up company's name, its document ids and titles, and the questions about them. */
const BRIGHTWELL_WORDS = [
  "brightwell",
  "bw_",
  ...manifest.documents.map((document) => document.title),
  ...CURATED_SUGGESTIONS.map((suggestion) => suggestion.text),
].map((word) => word.toLowerCase());

const wordsOfOurs = (text: string) => BRIGHTWELL_WORDS.filter((word) => text.toLowerCase().includes(word));

const NO_QUESTIONS: OverviewTotals = {
  questions: 0,
  grounded: 0,
  groundedPercent: null,
  noEvidence: 0,
  medianLatencyMs: null,
  latencySamples: 0,
  p95LatencyMs: null,
  errors: 0,
  rated: 0,
  thumbsDown: 0,
  retrievals: 0,
  keywordOnly: 0,
};
const zeros = <K extends string>(keys: readonly K[]) => Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>;

const CONFIG: BrainConfig = {
  models: { answer: "@cf/deepseek-ai/deepseek-v4.1-flash-1214", embedding: "@cf/baai/bge-m3", reranker: "@cf/baai/bge-reranker-base" },
  retrieval: { mode: "hybrid", passages: 8, rerankFloor: 0.05, configVersion: "real-stack" },
  activeGenerationId: null,
  connectors: [
    { id: "uploads", kind: "upload", status: "active" },
    { id: "support-desk", kind: "action", approval: true, status: "connected" },
    { id: "github", kind: "github", status: "not_connected", connectable: true },
    { id: "google-drive", kind: "google-drive", status: "not_connected", connectable: true },
    { id: "chat-files", kind: "chat-files", status: "off" },
  ],
  chats: { months: null, wouldDelete: { 12: { chats: 0, requests: 0 }, 6: { chats: 0, requests: 0 }, 3: { chats: 0, requests: 0 } } },
};

/** What Brain answers on day one, by path. A path a page starts to read has to be added here. */
const answers = (isAdmin: boolean): Record<string, unknown> => ({
  "/shell": {
    identity: { ...(isAdmin ? admin : member), readableDocumentCount: 0 },
    conversations: [],
    workspace: DEFAULT_WORKSPACE_BRANDING,
    corpus: isAdmin ? { embeddingStorageStatus: emptyEmbeddingStorageStatus, retrievalMode: "hybrid" } : null,
    unseenOutcomeAt: null,
    chatFiles: false,
    connectedApps: null,
    canInvite: isAdmin,
  },
  "/workspace": DEFAULT_WORKSPACE_BRANDING,
  "/auth/invite/check": { open: true },
  "/auth/reset/check": { open: true, email: "kim@acme.test" },
  "/connected-apps": { access: null },
  "/connected-apps/consent": {
    accountId: "u1",
    account: "kim@acme.test",
    name: "Claude",
    publisher: "claude.ai",
    redirectHost: "claude.ai",
    local: false,
  },
  "/suggestions": { suggestions: [] },
  "/library": { documents: [] },
  "/document-requests": { requests: [] },
  "/config": CONFIG,
  "/admin/overview": {
    range: "7d",
    generatedAt: 0,
    current: NO_QUESTIONS,
    previous: NO_QUESTIONS,
    daily: [1, 2, 3, 4, 5, 6, 7].map((day) => ({ ...NO_QUESTIONS, day: `2027-01-0${day}` })),
  },
  "/admin/health": {
    checkedAt: 0,
    services: [
      { service: "corpus_db", status: "ok", detail: "ok" },
      { service: "vector_index", status: "warning", detail: "no_active_generation" },
      { service: "openrouter", status: "warning", detail: "no_calls_yet" },
    ],
  },
  "/admin/to-fix/summary": { questions: 0, documents: 0, conflicts: 0 },
  "/admin/to-fix": { generatedAt: 0, items: [], draftOpen: false, canAct: true, check: null },
  "/admin/sources": { active: null, draft: null, documents: [], pastGenerations: [], history: { drafts: [], syncs: [] } },
  "/admin/activity": {
    range: "7d",
    total: 0,
    counts: zeros(ACTIVITY_OUTCOMES),
    feedbackCounts: zeros(ACTIVITY_FEEDBACK),
    rows: [],
    nextCursor: null,
  },
  "/admin/changes": { changes: [], people: [], nextCursor: null },
  "/admin/people": { people: [], matched: 0, total: 1, enabledTotal: 1, adminTotal: 1, activeDocuments: 0, nextCursor: null },
  "/admin/people/count": { total: 1, enabledTotal: 1, activeDocuments: 0, uploadedDocuments: 0 },
  "/admin/groups": { groups: [] },
  "/admin/invites": { invites: [] },
  "/admin/connectors/github": { connector: null, keyReady: false },
  "/admin/connectors/drive": { shareAddress: null, folders: [] },
});

/** Brain's shell for an admin who can read none of the documents that are live. */
const liveShell = (storedDocuments: number) => ({
  ...(answers(true)["/shell"] as object),
  corpus: {
    embeddingStorageStatus: { ...emptyEmbeddingStorageStatus, storedDocuments, activeVersionId: "g1", corpusStatus: "active" },
    retrievalMode: "hybrid",
  },
});

let asked: string[];

beforeEach(() => {
  setViewport(1440);
  asked = [];
});
afterEach(() => {
  cleanup();
  clearViewport();
});

/** `brain`: what Brain answers instead of its day-one answers, by path. */
type Visit = { isAdmin?: boolean; inApp?: boolean; brain?: Record<string, unknown> };

/** Draws a page inside the shell its layout gives it, as the person would see it. */
async function open(address: string, page: () => Promise<ReactNode>, { isAdmin = true, inApp = true, brain = {} }: Visit = {}): Promise<string> {
  platform.url = new URL(address, "https://brain.acme.test");
  window.history.replaceState(null, "", address);
  const known = { ...answers(isAdmin), ...brain };
  asked = [];
  platform.brain.mockImplementation(async (request) => {
    const { pathname } = new URL(request.url);
    asked.push(pathname);
    return pathname in known
      ? Response.json(known[pathname])
      : Response.json({ code: "INTERNAL_ERROR", message: `no answer for ${pathname}` }, { status: 500 });
  });
  const drawn = await page();
  if (!inApp) {
    render(drawn);
  } else {
    const { conversations, ...shell } = await loadShellData();
    render(
      <AppShell {...shell} initialConversations={conversations}>
        {drawn}
      </AppShell>,
    );
  }
  // What a page asks for once it's up (suggestions, connectors) has answered too.
  await vi.waitFor(() => expect(screen.queryByText(/^Loading/)).toBeNull());
  expect(asked.filter((read) => !(read in known))).toEqual([]);
  expect(screen.queryByText(/^Couldn't/)).toBeNull();
  return document.body.innerHTML;
}

const search = <T,>(value: T) => ({ searchParams: Promise.resolve(value) });

describe("a company's own install on its first day", () => {
  it.each<[string, string, () => Promise<ReactNode>, { isAdmin?: boolean; inApp?: boolean }, string]>([
    ["sign-in", "/login", () => LoginPage(search({})), { inApp: false }, "Sign in to Useful Brain"],
    ["an invite", "/invite/t", () => InvitePage({ params: Promise.resolve({ token: "t" }) }), { inApp: false }, "ask about your company's documents"],
    ["a reset link", "/reset/t", () => ResetPage({ params: Promise.resolve({ token: "t" }) }), { inApp: false }, "Choose a new password"],
    ["connecting an app", "/oauth/authorize", () => ConnectAppPage(search({})), { inApp: false }, "read your company's documents as you"],
    ["a member's chat", "/chat", ChatPage, { isAdmin: false }, "There are no documents you can read yet. Your admin adds them and picks who can read them."],
    ["an admin's chat", "/chat", ChatPage, {}, "No documents are live yet"],
    ["a member's Library", "/library", LibraryPage, { isAdmin: false }, "Your admin adds them and picks who can read them."],
    ["an admin's Library", "/library", LibraryPage, {}, "Upload documents in Sources, then promote the draft they build."],
    ["Overview", "/admin/overview", () => OverviewPage(search({})), {}, "No documents are live yet"],
    ["Sources", "/admin/sources", () => SourcesPage(search({})), {}, "No documents are live yet"],
    ["the upload window", "/admin/sources?upload=1", () => SourcesPage(search({ upload: "1" })), {}, "Upload documents"],
    ["To fix", "/admin/to-fix", ToFixPage, {}, "No documents are live yet"],
    ["Activity", "/admin/activity", () => ActivityPage(search({})), {}, "No documents are live yet"],
    ["Activity's admin changes", "/admin/activity?view=changes", () => ActivityPage(search({ view: "changes" })), {}, "No admin changes yet"],
    ["People", "/admin/people", PeoplePage, {}, "People"],
  ])("%s says what's true, and nothing of Brightwell", async (_name, address, page, who, says) => {
    const html = await open(address, page, who);
    expect(document.body.textContent).toContain(says);
    expect(wordsOfOurs(html)).toEqual([]);
  });

  it("Settings and Search say nothing of Brightwell in any section", async () => {
    await Promise.all([prefetchSearch(), prefetchSettings()]);
    await open("/admin/sources?settings=1", () => SourcesPage(search({})));
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    const sections = within(within(dialog).getByRole("navigation", { name: "Settings sections" })).getAllByRole("button");
    for (const section of sections) {
      fireEvent.click(section);
      expect(wordsOfOurs(document.body.innerHTML), section.textContent ?? "").toEqual([]);
    }
    fireEvent.click(within(dialog).getByRole("button", { name: "Connectors" }));
    expect(await within(dialog).findByText("GitHub isn't set up yet. The operator needs to add its key.")).toBeInTheDocument();
    cleanup();

    await open("/admin/sources", () => SourcesPage(search({})));
    fireEvent.click(screen.getByRole("button", { name: /Search/ }));
    const pages = await screen.findByRole("group", { name: "Pages" });
    expect(pages).not.toHaveTextContent("Evals");
    expect(wordsOfOurs(document.body.innerHTML)).toEqual([]);
  });

  it("a used invite or reset link says nothing of Brightwell", async () => {
    const used = { "/auth/invite/check": { open: false }, "/auth/reset/check": { open: false } };
    for (const [kind, page] of [["invite", InvitePage], ["reset", ResetPage]] as const) {
      const html = await open(`/${kind}/t`, () => page({ params: Promise.resolve({ token: "t" }) }), { inApp: false, brain: used });
      expect(screen.getByRole("heading", { name: `This ${kind} link is no longer valid` })).toBeInTheDocument();
      expect(wordsOfOurs(html)).toEqual([]);
      cleanup();
    }
  });

  it("names no company in a tab's title", async () => {
    await open("/login", () => LoginPage(search({})), { inApp: false });
    const titles: Metadata[] = await Promise.all([appMetadata(), loginMetadata(), inviteMetadata(), resetMetadata()]);
    expect(titles.map(({ title }) => title)).toEqual(["Useful Brain", "Useful Brain", "Useful Brain", "Useful Brain"]);
  });

  it("nudges an admin once to name the company, right where it's set, and a member never", async () => {
    await prefetchSettings();
    await open("/chat", ChatPage, { isAdmin: false });
    expect(screen.queryByRole("button", { name: "Name your company" })).toBeNull();
    cleanup();
    await open("/admin/overview", () => OverviewPage(search({})));
    const pushed = vi.spyOn(window.history, "pushState");
    fireEvent.click(screen.getByRole("button", { name: "Name your company" }));
    expect(pushed).toHaveBeenCalledWith(null, "", "/admin/overview?settings=1");
    pushed.mockRestore();
  });

  it("has no evals, by address either, and no marketing page", async () => {
    await expect(OpenPage()).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
    await open("/admin/overview", () => OverviewPage(search({})));
    expect(document.body).not.toHaveTextContent(/evals/i);
    expect(document.querySelector('a[href^="/open"]')).toBeNull();
    expect(asked.some((read) => read.startsWith("/admin/evals"))).toBe(false);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(open("/admin/evals", () => EvalsPage(search({})))).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
  });

  it("offers no work on documents before there are any", async () => {
    await open("/admin/sources", () => SourcesPage(search({})));
    expect(screen.queryByRole("button", { name: "Re-index" })).toBeNull();
    cleanup();
    await open("/admin/to-fix", ToFixPage);
    expect(screen.queryByRole("button", { name: "Check documents" })).toBeNull();
    cleanup();
    await open("/admin/to-fix", ToFixPage, { brain: { "/shell": liveShell(3) } });
    expect(screen.getByRole("button", { name: "Check documents" })).toBeInTheDocument();
  });

  it.each<[string, Record<string, unknown>, () => HTMLElement]>([
    ["there is something to fix", { "/admin/to-fix/summary": { questions: 1, documents: 0, conflicts: 0 } }, () => screen.getByRole("link", { name: "1 thing to fix" })],
    ["a question was asked", { "/admin/activity": { ...(answers(true)["/admin/activity"] as object), total: 1, counts: { ...zeros(ACTIVITY_OUTCOMES), error: 1 } } }, () => screen.getByRole("radiogroup", { name: /outcome/i })],
  ])("Activity keeps the questions from before the library was emptied while %s", async (_why, brain, shown) => {
    // With a filter that matches none of them.
    await open("/admin/activity?outcome=no_evidence", () => ActivityPage(search({ outcome: "no_evidence" })), { brain });
    expect(screen.queryByText("No documents are live yet")).toBeNull();
    expect(shown()).toBeInTheDocument();
  });
});

/** Where our made-up company belongs: its evals, the demo, the gallery, and the parts a company's install never shows. */
const OURS = [
  "src/lib/eval/",
  "src/lib/demo/",
  "src/components/open/",
  "src/app/design-check/",
  "src/lib/sample-company.ts",
  // Each tied to a Brightwell document, so an install that doesn't hold it never offers one.
  "src/lib/store/suggestions.ts",
  // The sample answer, drawn only where `sample` says so (rendered above without it).
  "src/components/auth/proof-stage.tsx",
  // Stands in for the speech model in the UI suite's own build.
  "src/components/chat/dictation/scripted-engine.ts",
];

/** Code without its comments, which nobody using the app sees. */
const withoutComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe.each<[string, string, () => Promise<ReactNode>, string]>([
  ["chat", "/chat", ChatPage, "There are no documents you can read yet. Add some in Sources."],
  ["Library", "/library", LibraryPage, "Upload documents in Sources, then promote the draft they build."],
])("%s, for an admin who can read nothing", (_name, address, page, addSome) => {
  it("says none of the live documents are shared with them, and where that's changed", async () => {
    await open(address, page, { brain: { "/shell": liveShell(3) } });
    const text = screen.getByRole("main").textContent;
    expect(text).toContain("None of the live documents are shared with you. Change who can read them in Sources.");
    expect(text).not.toContain(addSome);
  });

  it("says how to add some once every document was deleted", async () => {
    await open(address, page, { brain: { "/shell": liveShell(0) } });
    expect(screen.getByRole("main").textContent).toContain(addSome);
  });
});

it("names Brightwell in no other code: screens, prompts, tool descriptions and errors included", () => {
  const files = ["src", "workers/brain/src", "workers/ingestion/src"].flatMap((root) =>
    readdirSync(root, { recursive: true, encoding: "utf8" }).map((file) => path.posix.join(root, file)),
  );
  const checked = files.filter(
    (file) => /\.(ts|tsx|css)$/.test(file) && !/\.test\.|\/test-|^src\/test\//.test(file) && !OURS.some((ours) => file.startsWith(ours)),
  );
  expect(checked.length).toBeGreaterThan(300);
  const found = checked.flatMap((file) =>
    withoutComments(readFileSync(file, "utf8"))
      // The type of an eval's category.
      .replaceAll("BrightwellCategory", "")
      .split("\n")
      // An import names a file, not something anyone reads.
      .filter((line) => !/^\s*(import|export) .* from |^\} from /.test(line) && wordsOfOurs(line).length > 0)
      .map((line) => `${file}: ${line.trim()}`),
  );
  expect(found).toEqual([]);
});
