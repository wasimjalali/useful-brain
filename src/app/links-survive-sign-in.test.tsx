import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { getURLFromRedirectError } from "next/dist/client/components/redirect";
import { NextRequest } from "next/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Each kind of link, opened signed out: the proxy, the page's own redirect, the sign-in page and its form, all real.
 * Only the platform is stood in for: Next's request headers, Brain's answers and the browser's page load.
 */
const ORIGIN = "https://brain.brightwell.example";
const platform = vi.hoisted(() => ({
  headers: new Headers(),
  fullLoad: vi.fn(),
  brain: vi.fn<(request: Request) => Promise<Response>>(),
}));
vi.mock("next/headers", () => ({ headers: async () => platform.headers }));
vi.mock("@/lib/full-load", () => ({ fullLoad: platform.fullLoad }));
vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: async () => ({ env: { IDENTITY_MODE: "session", BRAIN: { fetch: platform.brain } } }),
}));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

import { changesHref } from "@/app/(app)/admin/activity/changes";
import { activityHref } from "@/app/(app)/admin/activity/mappers";
import AdminLayout from "@/app/(app)/admin/layout";
import { uploadHref } from "@/app/(app)/admin/overview/mappers";
import { generateMetadata } from "@/app/(app)/layout";
import TicketPage from "@/app/(app)/tickets/[id]/page";
import LoginPage from "@/app/login/page";
import { LEGACY_REDIRECTS } from "@/app/redirects";
import { runHref } from "@/components/admin/evals/run-href";
import { ChatSession, type ChatActions } from "@/components/chat/chat-view";
import { applyEvidenceUrl } from "@/components/chat/evidence-url";
import { warmLateParts } from "@/components/chat/late-parts";
import type { ChatTurnState } from "@/components/chat/turn-model";
import { LibraryClient } from "@/components/library/library-client";
import { documentHref } from "@/components/search/document-href";
import { AppShell } from "@/components/shell/app-shell";
import { clearViewport, member, setViewport } from "@/components/shell/test-support";
import { SessionRequiredError } from "@/lib/auth/session-errors";
import { signInPathTo } from "@/lib/auth/return-path";
import { workerErrorResponse } from "@/lib/cf/worker-errors";
import { actionSuccess } from "@/lib/rag/app-errors";
import { emptyEmbeddingStorageStatus } from "@/lib/rag/storage-records";
import { SAMPLE_WORKSPACE_BRANDING } from "@/lib/workspace-branding";
import { proxy } from "@/proxy";

const signedOutBrain = async (request: Request) =>
  new URL(request.url).pathname === "/workspace"
    ? Response.json(SAMPLE_WORKSPACE_BRANDING)
    : workerErrorResponse(new SessionRequiredError(), "request-1");

beforeAll(warmLateParts);

beforeEach(() => {
  setViewport(1440);
  platform.fullLoad.mockClear();
  platform.brain.mockImplementation(signedOutBrain);
});

afterEach(() => {
  cleanup();
  clearViewport();
  vi.unstubAllGlobals();
});

/** The request as the page gets it: the proxy's answer names the headers Next hands on. */
async function throughProxy(address: string): Promise<void> {
  const request = new NextRequest(new URL(address, ORIGIN), { headers: { "x-linked-page": "/library?doc=forged" } });
  const response = await proxy(request);
  expect(response.headers.get("x-middleware-next")).toBe("1");
  const listed = response.headers.get("x-middleware-override-headers");
  platform.headers =
    listed === null
      ? new Headers(request.headers)
      : new Headers(
          listed
            .split(",")
            .filter(Boolean)
            .map((name): [string, string] => [name, response.headers.get(`x-middleware-request-${name}`)!]),
        );
}

async function redirectOf(draw: () => Promise<unknown>): Promise<string> {
  const error = await draw().then(
    () => null,
    (thrown: unknown) => thrown,
  );
  if (!isRedirectError(error)) throw new Error(`Expected a redirect, got ${String(error)}`);
  return getURLFromRedirectError(error);
}

/** Every part of the page that can send someone to sign in. Whichever is first, it's the same address. */
async function signInFor(address: string): Promise<string> {
  await throughProxy(address);
  const { pathname } = new URL(address, ORIGIN);
  const parts: Array<() => Promise<unknown>> = [generateMetadata];
  if (pathname.startsWith("/admin/")) parts.push(() => AdminLayout({ children: null }));
  if (pathname.startsWith("/tickets/")) {
    parts.push(() => TicketPage({ params: Promise.resolve({ id: pathname.split("/")[2] }) }));
  }
  const [first, ...rest] = await Promise.all(parts.map(redirectOf));
  for (const other of rest) expect(other).toBe(first);
  return first;
}

/** Signs in on the page at `signIn` and says where the form goes. */
async function signInAt(signIn: string): Promise<string> {
  await throughProxy(signIn);
  const url = new URL(signIn, ORIGIN);
  expect(url.pathname).toBe("/login");
  const next = url.searchParams.getAll("next");
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
  render(await LoginPage({ searchParams: Promise.resolve(next.length > 0 ? { next: next.length > 1 ? next : next[0] } : {}) }));
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "maya@brightwell.example" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "a long password" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(platform.fullLoad).toHaveBeenCalledOnce());
  return platform.fullLoad.mock.calls[0][0] as string;
}

const openSignedOut = async (address: string) => signInAt(await signInFor(address));

const citation = applyEvidenceUrl("", { evidence: true, doc: "doc-1", c: 2, m: "message-1" });

describe("a link opened signed out comes back after sign-in", () => {
  it.each([
    ["a new chat", "/chat"],
    ["a document, as search, Claude and ChatGPT link it", documentHref("doc-1", null)],
    ["a document at a section", documentHref("doc-1", "Pay & benefits: congé parental")],
    ["a chat about one document", "/chat?scope=doc-1"],
    ["a new chat with settings open", LEGACY_REDIRECTS["/settings"]],
    ["a saved chat", "/chat/conversation-1"],
    ["a saved chat with a document", `/chat/conversation-1?${applyEvidenceUrl("", { evidence: true, doc: "doc-1", c: null })}`],
    ["a saved chat with a citation", `/chat/conversation-1?${citation}`],
    ["the Library", "/library"],
    ["a Library document", "/library?doc=doc-1"],
    ["your requests", "/library?view=requests"],
    ["the Library with a document and settings open", "/library?doc=doc-1&settings=1"],
    ["a ticket", "/tickets/SUP-1042"],
    ["overview", "/admin/overview?range=30d"],
    ["activity", activityHref("no_evidence", "down", "30d")],
    ["changes", changesHref({ kind: "people", person: "maya" })],
    ["evals", LEGACY_REDIRECTS["/evaluations"]],
    ["an eval run", runHref("run-1")],
    ["people", "/admin/people"],
    ["sources", LEGACY_REDIRECTS["/knowledge"]],
    ["an upload for a question", uploadHref("How long is parental leave, and who's eligible?")],
    ["an upload for a question with a line break", uploadHref("How long is parental leave?\nAnd for Dublin?")],
    ["an upload for a long question", uploadHref("How long is parental leave? ".repeat(20))],
    ["to fix", "/admin/to-fix"],
  ])("%s", async (_name, link) => {
    expect(await openSignedOut(link)).toBe(link);
    // The app's own Sign in button, when the session ends with this page open.
    expect(signInPathTo(link)).toBe(await signInFor(link));
  });

  it("without what somebody else added to it", async () => {
    expect(await openSignedOut("/library?doc=doc-1&utm_source=chatgpt.com")).toBe("/library?doc=doc-1");
  });

  it.each(["/chat?doc=%2F%2Fevil.example", "/chat?viewAs=maya"])("without a part that isn't carried: %s", async (link) => {
    expect(await openSignedOut(link)).toBe("/chat");
  });

  it("the same whether or not the page exists, and asking Brain only who is signed in", async () => {
    platform.brain.mockClear();
    await signInFor("/library?doc=no-such-document");
    expect(platform.brain.mock.calls.map(([request]) => new URL(request.url).pathname)).toEqual(["/shell"]);
  });
});

describe("an address that isn't one of the app's pages goes home", () => {
  it.each(["//evil.example/library", "https://evil.example/library", "/api/health", "/library/../api/health", "/login?next=/library", "/library&next=//evil.example"])(
    "%s",
    async (next) => {
      expect(await signInAt(`/login?${new URLSearchParams({ next })}`)).toBe("/");
    },
  );

  it("and so does an address named twice", async () => {
    expect(await signInAt("/login?next=/library&next=//evil.example")).toBe("/");
  });
});

describe("Copy link", () => {
  const reader = {
    id: "doc-1",
    title: "Parental Leave Policy",
    fileName: "parental-leave-policy.md",
    version: "2.0",
    effectiveDate: null,
    reviewBy: null,
    ownerDepartment: "HR",
    readers: { kind: "everyone" as const, names: [] },
    hasOriginal: false,
    sections: [{ heading: "Paid leave", text: "Eligible employees receive sixteen weeks of paid leave." }],
  };
  const spans = [{ section: 0, start: 0, end: 55, citation: "[1]", active: true }];
  const answered: ChatTurnState = {
    id: "turn-1",
    question: "How long is parental leave?",
    answer: {
      question: "How long is parental leave?",
      answer: "Sixteen weeks",
      answerModel: "model",
      structuredAnswer: { answerType: "grounded", paragraphs: [{ text: "Sixteen weeks [1].", citations: ["[1]"] }] },
      retrieval: {
        embeddingModel: "embed",
        embeddingDimensions: 1024,
        results: [
          {
            rank: 1,
            score: 0.9,
            chunkId: "chunk-1",
            source: "doc-1.md",
            section: "Paid leave",
            text: "Eligible employees receive sixteen weeks of paid leave.",
            tokenEstimate: 10,
            citationLabel: "[1]",
            documentId: "doc-1",
            keywordScore: 0.8,
            vectorScore: 0.8,
            rerankScore: 0.9,
          },
        ],
      },
      conversationId: "conversation-1",
      assistantMessageId: "message-1",
      corpusGenerationId: "generation-1",
    },
    error: null,
    answerType: "grounded",
    latencyMs: 2100,
    passagesRetrieved: 1,
    feedback: null,
    documentRequested: false,
  };
  const actions = {
    loadDocument: async ({ citation }) => actionSuccess(citation ? { ...reader, spans } : reader),
  } as Partial<ChatActions> as ChatActions;
  const chat = (turns: ChatTurnState[] | null) => (
    <ChatSession
      actions={actions}
      askAction={async () => actionSuccess(answered.answer!)}
      initialConversation={turns && { id: "conversation-1", title: "Parental leave", turns }}
    />
  );
  const library = (
    <LibraryClient
      documents={[
        { id: "doc-1", title: "Parental Leave Policy", department: "HR", readers: reader.readers, effectiveDate: null, reviewBy: null, headings: [] },
      ]}
      requests={[]}
    />
  );

  it.each([
    ["a Library document", "/library?doc=doc-1", library, "Copy link", /^\/library\?doc=doc-1$/],
    ["a document beside a new chat", documentHref("doc-1", "Paid leave"), chat(null), "Copy link", /^\/chat\?.*doc=doc-1/],
    ["a document beside a saved chat", "/chat/conversation-1?doc=doc-1", chat([answered]), "Copy link", /^\/chat\/conversation-1\?.*doc=doc-1/],
    [
      "a passage",
      `/chat/conversation-1?${applyEvidenceUrl("", { evidence: true, doc: "doc-1", c: 1, m: "message-1" })}`,
      chat([answered]),
      "Copy link to passage",
      /^\/chat\/conversation-1\?.*doc=doc-1.*c=1.*m=message-1/,
    ],
  ])("for %s copies a link that survives sign-in", async (_name, address, page, item, expected) => {
    // Still signed in: the Library's reader asks Brain itself.
    platform.brain.mockImplementation(async () => Response.json(reader));
    // The page's own background reads answer when they like; nothing here waits on them.
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    const writeText = vi.fn<(link: string) => Promise<void>>(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    window.history.replaceState(null, "", address);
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
        {page}
      </AppShell>,
    );
    const document = screen.getByRole("complementary", { name: "Document" });
    await within(document).findByRole("heading", { level: 2, name: "Parental Leave Policy" });
    fireEvent.pointerDown(await within(document).findByRole("button", { name: "More" }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole("menuitem", { name: item }));
    await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
    const copied = new URL(writeText.mock.calls[0][0]);
    const link = `${copied.pathname}${copied.search}`;
    expect(link).toMatch(expected);
    cleanup();
    platform.brain.mockImplementation(signedOutBrain);
    expect(await openSignedOut(link)).toBe(link);
  });
});
