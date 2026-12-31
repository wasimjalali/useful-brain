import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { takeRefresh } from "@/components/shell/page-freshness";
import type { SourcesResponse, UploadRequest, UploadResponse, UploadStatus } from "@/lib/contracts/sources";
import type { DraftCheckResponse, StartCheckResponse } from "@/lib/contracts/to-fix";
import type { ActionResult } from "@/lib/rag/app-errors";

// The panel has its own tests; here it only runs the read it was given.
vi.mock("@/components/chat/evidence/document-panel", () => ({
  DocumentPanel: ({ title, readDraft }: { title: string; readDraft?: () => Promise<unknown> }) => (
    <aside aria-label="Document">
      {title}
      <button onClick={() => void readDraft?.()} type="button">
        {readDraft ? "Read the draft" : "Read the live one"}
      </button>
    </aside>
  ),
}));

import { SourcesWorkspace, SOURCES_MAX_POLLS, SOURCES_POLL_MS, type SourcesActions } from "./sources-workspace";
import { UPLOAD_MAX_POLLS } from "./upload-flow";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const NOW = Date.UTC(2026, 8, 6);

function sources(over: Partial<SourcesResponse> = {}): SourcesResponse {
  return {
    active: { id: "g-c305cf57", promotedAt: NOW, documents: 62, chunks: 787, retrieval: "hybrid" },
    draft: null,
    documents: [
      { id: "d1", title: "Leave Policy", fileName: "leave-policy.md", department: "hr", readers: { kind: "everyone", names: [] }, chunks: 4, updatedAt: NOW, effectiveDate: null, reviewBy: null, status: "active" },
      { id: "d2", title: "Expenses", fileName: "expenses.pdf", department: "finance", readers: { kind: "departments", names: ["finance"] }, chunks: 6, updatedAt: NOW, effectiveDate: null, reviewBy: null, status: "active" },
    ],
    pastGenerations: [],
    history: { drafts: [], syncs: [] },
    ...over,
  };
}

const building = (embeddedChunks = 10) =>
  sources({ draft: { id: "g-7d19a4e0", kind: "upload", state: "building", revision: 1, embeddedChunks, totalChunks: 58, documents: 2, removed: 0, changed: 0, failedFiles: 0, canRerunChecks: false } });
const passed = () =>
  sources({
    draft: {
      id: "g-7d19a4e0",
      kind: "upload",
      state: "checks_passed",
      revision: 3,
      embeddedChunks: 58,
      totalChunks: 58,
      documents: 2,
      removed: 0,
      changed: 0,
      failedFiles: 0,
      checks: { reconciled: true, aclLeaks: 0, liveRecall: 0.995, titleSearch: null, errorCode: null },
      canRerunChecks: false,
    },
  });

const ok = <T,>(data: T): ActionResult<T> => ({ ok: true, data });
const fail = (message: string): ActionResult<never> => ({
  ok: false,
  error: { code: "INTERNAL_ERROR", message, retryable: true },
});

const signedOut: ActionResult<never> = { ok: false, error: { code: "AUTH_REQUIRED", message: "Sign in to continue.", retryable: false } };

function actions(over: Partial<SourcesActions> = {}): SourcesActions {
  return {
    loadSources: vi.fn(async () => ok(sources())),
    reindex: vi.fn(async () => ok({ ok: true as const, generationId: "g-new" })),
    promoteDraft: vi.fn(async (id: string) => ok({ ok: true as const, generationId: id })),
    discardDraft: vi.fn(async (id: string) => ok({ ok: true as const, generationId: id })),
    rerunChecks: vi.fn(async (id: string) => ok({ ok: true as const, generationId: id })),
    readDraftDocument: vi.fn(async () => fail("not used here")),
    removeDocument: vi.fn(async () => ok({ ok: true as const, generationId: "g-open", actionId: "da-1" })),
    setDocumentReaders: vi.fn(async () => ok({ ok: true as const, generationId: "g-open", actionId: "da-2" })),
    rollback: vi.fn(async (id: string) => ok({ ok: true as const, generationId: id })),
    createUpload: vi.fn(async (request: UploadRequest) =>
      ok({ batchId: "b1", files: request.files.map((file, index) => ({ id: `f${index}`, name: file.name })) }),
    ),
    uploadStatus: vi.fn(async () => ok<UploadStatus>({ batchId: "b1", files: [] })),
    putFile: vi.fn(async () => ({ ok: true as const })),
    loadDraftCheck: vi.fn(async () => ok<DraftCheckResponse>({ check: { status: "done", at: NOW, partial: false }, conflicts: [] })),
    startCheck: vi.fn(async () => ok<StartCheckResponse>({ check: { status: "running", at: NOW, partial: false } })),
    notAConflict: vi.fn(async () => ok({ ok: true as const })),
    suggestFix: vi.fn(async () => fail("not used here")),
    addFix: vi.fn(async () => fail("not used here")),
    replaceDocument: vi.fn(async () => fail("not used here")),
    ...over,
  };
}

function mount(initial: SourcesResponse, a: SourcesActions, extra: { initialUploadOpen?: boolean } = {}) {
  return render(<SourcesWorkspace actions={a} initial={initial} peopleTotal={148} {...extra} />);
}

async function tick(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  refresh.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("SourcesWorkspace rendering", () => {
  it("shows the state, counts and rows from the server data", () => {
    mount(sources(), actions());
    expect(screen.getByRole("heading", { name: "Sources" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /^62 documents live, updated / })).toBeInTheDocument();
    expect(screen.getByText("Leave Policy")).toBeInTheDocument();
  });

  it("filters by search and by status chip", () => {
    const both = sources();
    mount({ ...both, documents: [...both.documents, { ...both.documents[0]!, id: "d-new", title: "New Draft", fileName: "new-draft.md", status: "draft" }] }, actions());
    fireEvent.change(screen.getByRole("searchbox", { name: "Search documents and file names" }), { target: { value: "expenses.pdf" } });
    expect(screen.queryByText("Leave Policy")).not.toBeInTheDocument();
    expect(screen.getByText("Expenses")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: /Draft\s*1/ }));
    expect(screen.queryByText("Expenses")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show all documents" }));
    expect(screen.getByText("New Draft")).toBeInTheDocument();
    expect(screen.getByText("Leave Policy")).toBeInTheDocument();
  });

  it("asks before a re-index, and Cancel starts nothing", async () => {
    const a = actions();
    mount(sources(), a);
    fireEvent.click(screen.getByRole("button", { name: "Re-index" }));
    const dialog = screen.getByRole("alertdialog", { name: "Re-index all documents" });
    expect(dialog).toHaveTextContent("Readers keep the current generation until you promote it.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await tick(0);
    expect(a.reindex).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("starts a re-index once confirmed and shows a refusal from Brain", async () => {
    const a = actions({ reindex: vi.fn(async () => fail("A draft is open. Promote or discard it before you re-index.")) });
    mount(sources(), a);
    fireEvent.click(screen.getByRole("button", { name: "Re-index" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Re-index" }));
    await tick(0);
    expect(a.reindex).toHaveBeenCalledOnce();
    expect(screen.getByRole("alert")).toHaveTextContent("A draft is open. Promote or discard it before you re-index.");
  });

  it("offers Sign in, once, when the session ended", async () => {
    const ended = async () => signedOut;
    mount(sources(), actions({ promoteDraft: vi.fn(ended), loadSources: vi.fn(ended), reindex: vi.fn(ended) }));
    fireEvent.click(screen.getByRole("button", { name: "Re-index" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Re-index" }));
    await tick(0);
    expect(screen.getByRole("alert")).toHaveTextContent("Your session has ended. Sign in to continue.");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });

  it("shows an error and frees the buttons when the action call itself rejects", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const a = actions({ reindex: vi.fn(async () => Promise.reject(new Error("network down"))) });
    mount(sources(), a);
    fireEvent.click(screen.getByRole("button", { name: "Re-index" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Re-index" }));
    await tick(0);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't save the change. Try again.");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Re-index" })).toBeEnabled();
  });

  it("explains an open draft instead of starting a re-index", async () => {
    const a = actions();
    mount(passed(), a);
    fireEvent.click(screen.getByRole("button", { name: "Re-index" }));
    const dialog = screen.getByRole("alertdialog", { name: "A draft is open" });
    expect(dialog).toHaveTextContent("Promote or discard the open draft first.");
    expect(within(dialog).queryByRole("button", { name: "Re-index" })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await tick(0);
    expect(a.reindex).not.toHaveBeenCalled();
  });

  it("refreshes the page data after a re-index starts", async () => {
    const a = actions({ loadSources: vi.fn(async () => ok(building(0))) });
    mount(sources(), a);
    fireEvent.click(screen.getByRole("button", { name: "Re-index" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Re-index" }));
    await tick(0);
    expect(a.loadSources).toHaveBeenCalledOnce();
    expect(screen.getByText("Embedding 0 of 58 chunks · 2 documents")).toBeInTheDocument();
  });
});

describe("SourcesWorkspace polling", () => {
  it("does not poll when there is no draft or the checks are done", async () => {
    const a = actions();
    const first = mount(sources(), a);
    await tick(SOURCES_POLL_MS * 5);
    first.unmount();
    mount(passed(), a);
    await tick(SOURCES_POLL_MS * 5);
    expect(a.loadSources).not.toHaveBeenCalled();
  });

  it("polls every 2s while a draft builds and stops once checks pass", async () => {
    const loadSources = vi.fn<SourcesActions["loadSources"]>()
      .mockResolvedValueOnce(ok(building(30)))
      .mockResolvedValueOnce(ok(passed()))
      .mockResolvedValue(ok(passed()));
    mount(building(), actions({ loadSources }));
    await tick(SOURCES_POLL_MS - 1);
    expect(loadSources).not.toHaveBeenCalled();
    await tick(1);
    expect(loadSources).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Embedding 30 of 58 chunks · 2 documents")).toBeInTheDocument();
    await tick(SOURCES_POLL_MS);
    expect(loadSources).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("heading", { name: "A draft is ready to promote" })).toBeInTheDocument();
    await tick(SOURCES_POLL_MS * 5);
    expect(loadSources).toHaveBeenCalledTimes(2);
  });

  it("keeps one request in flight however slow the server is", async () => {
    let release: (value: ActionResult<SourcesResponse>) => void = () => undefined;
    const loadSources = vi.fn(
      () => new Promise<ActionResult<SourcesResponse>>((resolve) => { release = resolve; }),
    );
    mount(building(), actions({ loadSources }));
    await tick(SOURCES_POLL_MS * 6);
    expect(loadSources).toHaveBeenCalledTimes(1);
    await act(async () => release(ok(building(40))));
    await tick(SOURCES_POLL_MS);
    expect(loadSources).toHaveBeenCalledTimes(2);
  });

  it("stops polling on unmount", async () => {
    const a = actions({ loadSources: vi.fn(async () => ok(building())) });
    const view = mount(building(), a);
    await tick(SOURCES_POLL_MS);
    expect(a.loadSources).toHaveBeenCalledTimes(1);
    view.unmount();
    await tick(SOURCES_POLL_MS * 5);
    expect(a.loadSources).toHaveBeenCalledTimes(1);
  });

  it("stops after the poll bound", async () => {
    const a = actions({ loadSources: vi.fn(async () => ok(building())) });
    mount(building(), a);
    await tick(SOURCES_POLL_MS * (SOURCES_MAX_POLLS + 20));
    expect(a.loadSources).toHaveBeenCalledTimes(SOURCES_MAX_POLLS);
  });

  it("stops and shows a retry when a poll fails", async () => {
    const loadSources = vi.fn<SourcesActions["loadSources"]>()
      .mockResolvedValueOnce(fail("The corpus database didn't respond."))
      .mockResolvedValue(ok(building(50)));
    mount(building(), actions({ loadSources }));
    await tick(SOURCES_POLL_MS * 3);
    expect(loadSources).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent("The corpus database didn't respond.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await tick(SOURCES_POLL_MS);
    expect(loadSources).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("SourcesWorkspace when the call never reaches the server", () => {
  const offline = () => Promise.reject(new TypeError("Failed to fetch"));

  const unread = "Couldn't load the latest sources.";

  it("shows a retry when a poll is rejected, and polls on after it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const loadSources = vi.fn<SourcesActions["loadSources"]>()
      .mockImplementationOnce(offline)
      .mockResolvedValue(ok(building(50)));
    mount(building(), actions({ loadSources }));
    await tick(SOURCES_POLL_MS * 3);
    expect(loadSources).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent(unread);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await tick(SOURCES_POLL_MS);
    expect(loadSources).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await tick(SOURCES_POLL_MS);
    expect(loadSources).toHaveBeenCalledTimes(3);
  });

  async function reindex() {
    fireEvent.click(screen.getByRole("button", { name: "Re-index" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Re-index" }));
    await tick(0);
  }

  // A refresh that can't fetch turns into a full page load, which offline is the browser's error page.
  it("keeps the page when the reload after a change is rejected, and refreshes once Retry reads", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const loadSources = vi.fn<SourcesActions["loadSources"]>()
      .mockImplementationOnce(offline)
      .mockResolvedValue(ok(building(0)));
    mount(sources(), actions({ loadSources }));
    await reindex();
    expect(screen.getByRole("alert")).toHaveTextContent(unread);
    expect(screen.getByRole("alert")).not.toHaveTextContent("save");
    expect(refresh).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await tick(0);
    expect(refresh).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Building a draft" })).toBeInTheDocument();
    await tick(SOURCES_POLL_MS);
    expect(loadSources).toHaveBeenCalledTimes(3);
  });

  it("keeps the page when the reload after closing an upload is rejected", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const a = actions({ loadSources: vi.fn<SourcesActions["loadSources"]>().mockImplementation(offline) });
    mount(sources(), a);
    fireEvent.click(screen.getByRole("button", { name: "Upload documents" }));
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [new File(["x"], "a.md")] } });
    await tick(0);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await tick(0);
    expect(screen.getByRole("alert")).toHaveTextContent(unread);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("clears the alert and resumes progress when a page refresh brings newer data", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const a = actions({ loadSources: vi.fn<SourcesActions["loadSources"]>().mockImplementationOnce(offline).mockResolvedValue(ok(building(50))) });
    const view = mount(building(), a);
    await tick(SOURCES_POLL_MS);
    expect(screen.getByRole("alert")).toHaveTextContent(unread);
    view.rerender(<SourcesWorkspace actions={a} initial={building(20)} peopleTotal={12} />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await tick(SOURCES_POLL_MS);
    expect(a.loadSources).toHaveBeenCalledTimes(2);
  });

  const notSaved = "Couldn't save the change. Try again.";
  it.each([
    ["Promote draft", "Promote", "offline", offline, offline, notSaved, unread],
    ["Discard", "Discard", "offline", offline, offline, notSaved, unread],
    ["Promote draft", "Promote", "refused", async () => fail("Not promoted."), async () => fail("No answer."), "Not promoted.", "No answer."],
    ["Discard", "Discard", "refused", async () => fail("Not discarded."), async () => fail("No answer."), "Not discarded.", "No answer."],
  ])("says both that %s failed and that the reload did (%s, %s)", async (open, confirm, _how, step, read, stepSays, readSays) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const loadSources = vi.fn<SourcesActions["loadSources"]>().mockImplementationOnce(read).mockResolvedValue(ok(passed()));
    mount(passed(), actions({ loadSources, promoteDraft: vi.fn(step), discardDraft: vi.fn(step) }));
    fireEvent.click(screen.getByRole("button", { name: open }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: confirm }));
    await tick(0);
    expect(screen.getAllByRole("alert")).toHaveLength(2);
    expect(screen.getByText(stepSays)).toBeInTheDocument();
    expect(screen.getByText(readSays)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await tick(0);
    expect(screen.queryByText(readSays)).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(stepSays);
  });

  it("marks the other pages as changed even if the reload after a change never works", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    takeRefresh("/admin/sources");
    const view = mount(sources(), actions({ loadSources: vi.fn<SourcesActions["loadSources"]>().mockImplementation(offline) }));
    await reindex();
    view.unmount();
    expect(takeRefresh("/admin")).toBe(true);
  });

  it("leaves a refused step's message when a later read succeeds", async () => {
    const a = actions({
      loadSources: vi.fn(async () => ok(passed())),
      promoteDraft: vi.fn(async () => fail("The draft changed. Check it and promote again.")),
    });
    mount(passed(), a);
    fireEvent.click(screen.getByRole("button", { name: "Promote draft" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Promote" }));
    await tick(0);
    expect(a.loadSources).toHaveBeenCalledOnce();
    expect(screen.getByRole("alert")).toHaveTextContent("The draft changed.");
  });
});

describe("SourcesWorkspace promote and discard", () => {
  it("asks before promoting and does nothing on Cancel", async () => {
    const a = actions();
    mount(passed(), a);
    fireEvent.click(screen.getByRole("button", { name: "Promote draft" }));
    const dialog = screen.getByRole("alertdialog", { name: "Promote draft" });
    expect(a.promoteDraft).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await tick(0);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(a.promoteDraft).not.toHaveBeenCalled();
  });

  it("promotes the draft after confirming, then reloads the sources", async () => {
    const a = actions({ loadSources: vi.fn(async () => ok(sources())) });
    mount(passed(), a);
    fireEvent.click(screen.getByRole("button", { name: "Promote draft" }));
    fireEvent.click(within(screen.getByRole("alertdialog", { name: "Promote draft" })).getByRole("button", { name: "Promote" }));
    await tick(0);
    expect(a.promoteDraft).toHaveBeenCalledWith("g-7d19a4e0", 3);
    expect(a.loadSources).toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "A draft is ready to promote" })).not.toBeInTheDocument();
  });

  it("drops the kept pages after a change, and shows newer data when the page is read again", async () => {
    const a = actions({ loadSources: vi.fn(async () => ok(sources())) });
    const view = mount(passed(), a);
    fireEvent.click(screen.getByRole("button", { name: "Promote draft" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Promote" }));
    await tick(0);
    expect(refresh).toHaveBeenCalledOnce();
    view.rerender(<SourcesWorkspace actions={a} initial={sources({ documents: sources().documents.slice(1) })} peopleTotal={148} />);
    expect(screen.queryByText("Leave Policy")).toBeNull();
    expect(screen.getByText("Expenses")).toBeInTheDocument();
  });

  it("keeps the draft and shows Brain's message when promote is refused", async () => {
    const a = actions({
      promoteDraft: vi.fn(async () => fail("This draft hasn't passed its checks.")),
      loadSources: vi.fn(async () => ok(passed())),
    });
    mount(passed(), a);
    fireEvent.click(screen.getByRole("button", { name: "Promote draft" }));
    fireEvent.click(within(screen.getByRole("alertdialog", { name: "Promote draft" })).getByRole("button", { name: "Promote" }));
    await tick(0);
    expect(screen.getByRole("alert")).toHaveTextContent("This draft hasn't passed its checks.");
    expect(screen.getByRole("heading", { name: "A draft is ready to promote" })).toBeInTheDocument();
  });

  it("sends the draft as it was when the question opened, and reads it again when someone changed it", async () => {
    const newer = passed();
    const a = actions({
      promoteDraft: vi.fn(async () => fail("The draft changed since you opened this page. Look at it again first.")),
      loadSources: vi.fn(async () => ok({ ...newer, draft: { ...newer.draft!, revision: 4 } })),
    });
    mount(passed(), a);
    for (const revision of [3, 4]) {
      fireEvent.click(screen.getByRole("button", { name: "Promote draft" }));
      fireEvent.click(within(screen.getByRole("alertdialog", { name: "Promote draft" })).getByRole("button", { name: "Promote" }));
      await tick(0);
      expect(a.promoteDraft).toHaveBeenLastCalledWith("g-7d19a4e0", revision);
      expect(screen.getByRole("alert")).toHaveTextContent("The draft changed since you opened this page.");
    }
  });

  it("opens a draft file as the draft holds it, and closes it when the draft is gone", async () => {
    const ready = passed();
    const a = actions();
    mount(
      { ...ready, documents: [...ready.documents, { ...ready.documents[0]!, id: "d-new", title: "Site scan", fileName: "site-scan.pdf", status: "draft", draftReady: true }] },
      a,
    );
    fireEvent.click(screen.getByRole("button", { name: "Leave Policy" }));
    expect(screen.getByRole("complementary", { name: "Document" })).toHaveTextContent("Read the live one");
    fireEvent.click(screen.getByRole("button", { name: "Site scan" }));
    fireEvent.click(screen.getByRole("button", { name: "Read the draft" }));
    expect(a.readDraftDocument).toHaveBeenCalledExactlyOnceWith("g-7d19a4e0", "d-new");
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Discard" }));
    await tick(0);
    expect(screen.queryByRole("complementary", { name: "Document" })).toBeNull();
  });

  it.each([
    ["isn't ready any more", { draftReady: undefined }],
    ["was read again", { updatedAt: NOW + 1 }],
  ])("closes an open draft file once it %s", async (_, change) => {
    const scan = { ...sources().documents[0]!, id: "d-new", title: "Site scan", status: "draft" as const, draftReady: true };
    const draft = building().draft;
    const loadSources = vi.fn(async () => ok(sources({ draft, documents: [scan] })));
    mount(sources({ draft, documents: [scan] }), actions({ loadSources }));
    fireEvent.click(screen.getByRole("button", { name: "Site scan" }));
    await tick(SOURCES_POLL_MS);
    expect(screen.getByRole("complementary", { name: "Document" })).toBeInTheDocument();
    loadSources.mockResolvedValue(ok(sources({ draft, documents: [{ ...scan, ...change }] })));
    await tick(SOURCES_POLL_MS);
    expect(screen.queryByRole("complementary", { name: "Document" })).toBeNull();
  });

  it("asks before discarding and discards only after confirming", async () => {
    const a = actions();
    mount(passed(), a);
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    const dialog = screen.getByRole("alertdialog", { name: "Discard draft" });
    expect(a.discardDraft).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Discard" }));
    await tick(0);
    expect(a.discardDraft).toHaveBeenCalledWith("g-7d19a4e0", 3);
  });

  it("does not send a second request while one is in flight", async () => {
    let release: () => void = () => undefined;
    const promoteDraft = vi.fn(
      () => new Promise<ActionResult<{ ok: true; generationId: string }>>((resolve) => {
        release = () => resolve(ok({ ok: true as const, generationId: "g-7d19a4e0" }));
      }),
    );
    mount(passed(), actions({ promoteDraft }));
    fireEvent.click(screen.getByRole("button", { name: "Promote draft" }));
    const confirm = within(screen.getByRole("alertdialog", { name: "Promote draft" })).getByRole("button", { name: "Promote" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await tick(0);
    expect(promoteDraft).toHaveBeenCalledTimes(1);
    await act(async () => release());
  });
});

describe("SourcesWorkspace upload", () => {
  const md = (name: string, text = "# Title\n\nbody") => new File([text], name, { type: "text/markdown" });

  function addFiles(files: File[]) {
    const input = screen.getByLabelText("Choose files") as HTMLInputElement;
    fireEvent.change(input, { target: { files } });
  }

  it("opens the dialog from the header and when ?upload=1 asked for it", () => {
    const first = mount(sources(), actions());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Upload documents" }));
    expect(screen.getByRole("dialog", { name: "Upload documents" })).toBeInTheDocument();
    first.unmount();
    cleanup();
    mount(sources(), actions(), { initialUploadOpen: true });
    expect(screen.getByRole("dialog", { name: "Upload documents" })).toBeInTheDocument();
    expect(screen.getByText("All 148 people at your company.")).toBeInTheDocument();
  });

  it("creates the batch, then sends each file in order, then polls stages to Ready", async () => {
    const order: string[] = [];
    const a = actions({
      createUpload: vi.fn(async (request: UploadRequest) => {
        order.push("create");
        return ok({ batchId: "b1", files: request.files.map((file, index) => ({ id: `f${index}`, name: file.name })) });
      }),
      putFile: vi.fn(async (_batchId: string, fileId: string) => {
        order.push(`put:${fileId}`);
        return { ok: true as const };
      }),
    });
    let polls = 0;
    a.uploadStatus = vi.fn(async () => {
      order.push("status");
      polls += 1;
      const stage = polls === 1 ? "embedding" : "ready";
      return ok<UploadStatus>({ batchId: "b1", files: [{ id: "f0", name: "a.md", stage }, { id: "f1", name: "b.md", stage }] });
    });
    mount(sources(), a, { initialUploadOpen: true });
    addFiles([md("a.md"), md("b.md")]);
    await tick(0);
    expect(a.createUpload).toHaveBeenCalledOnce();
    const request = (a.createUpload as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(request.readers).toEqual({ kind: "everyone" });
    expect(request.files.map((file: { name: string }) => file.name)).toEqual(["a.md", "b.md"]);
    expect(request.files[0].size).toBe(md("a.md").size);
    expect(request.idempotencyKey).toMatch(/[0-9a-f-]{36}/);
    expect(order.slice(0, 3)).toEqual(["create", "put:f0", "put:f1"]);
    expect(screen.getByRole("button", { name: "Add to draft" })).toBeDisabled();
    await tick(1000);
    expect(screen.getAllByText("Embedding")).toHaveLength(2);
    await tick(1000);
    expect(screen.getByText("2 of 2 ready")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add to draft" })).toBeEnabled();
    const callsWhenReady = (a.uploadStatus as ReturnType<typeof vi.fn>).mock.calls.length;
    await tick(5000);
    expect((a.uploadStatus as ReturnType<typeof vi.fn>).mock.calls.length).toBe(callsWhenReady);
  });

  it("keeps one status request in flight", async () => {
    let release: (value: ActionResult<UploadStatus>) => void = () => undefined;
    const uploadStatus = vi.fn(() => new Promise<ActionResult<UploadStatus>>((resolve) => { release = resolve; }));
    mount(sources(), actions({ uploadStatus }), { initialUploadOpen: true });
    addFiles([md("a.md")]);
    await tick(5000);
    expect(uploadStatus).toHaveBeenCalledTimes(1);
    await act(async () => release(ok({ batchId: "b1", files: [{ id: "f0", name: "a.md", stage: "ready" }] })));
    expect(screen.getByText("1 of 1 ready")).toBeInTheDocument();
  });

  it("closes on Add to draft and reloads the page data", async () => {
    const a = actions({
      uploadStatus: vi.fn(async () => ok<UploadStatus>({ batchId: "b1", files: [{ id: "f0", name: "a.md", stage: "ready" }] })),
      loadSources: vi.fn(async () => ok(building(0))),
    });
    mount(sources(), a, { initialUploadOpen: true });
    addFiles([md("a.md")]);
    await tick(1000);
    fireEvent.click(screen.getByRole("button", { name: "Add to draft" }));
    await tick(0);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(a.loadSources).toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
    expect(screen.getByText("Embedding 0 of 58 chunks · 2 documents")).toBeInTheDocument();
  });

  it("marks files failed with the server message when the batch cannot be created", async () => {
    const a = actions({ createUpload: vi.fn(async () => fail("A draft is being checked. Wait for it to finish.")) });
    mount(sources(), a, { initialUploadOpen: true });
    addFiles([md("a.md")]);
    await tick(0);
    expect(screen.getByText("A draft is being checked. Wait for it to finish.")).toBeInTheDocument();
    expect(a.putFile).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Add to draft" })).toBeDisabled();
  });

  const setDate = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

  it("sends the batch's dates with its files and fixes them once a file starts", async () => {
    const a = actions();
    mount(sources(), a, { initialUploadOpen: true });
    setDate("Effective", "2026-03-01");
    addFiles([md("a.md")]);
    await tick(0);
    expect(a.createUpload).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ dates: { effectiveDate: "2026-03-01", reviewBy: null } }),
    );
    expect(screen.getByLabelText("Effective")).toBeDisabled();
    expect(screen.getByLabelText("Review by")).toBeDisabled();
  });

  it.each([
    ["Keep dates", "keep"],
    ["Replace dates", "replace"],
  ] as const)("asks once before replacing old dates, then resends the same request: %s", async (button, choice) => {
    const createUpload = vi.fn(async (request: UploadRequest) =>
      ok<UploadResponse>(
        request.replacedDates
          ? { batchId: "b1", files: request.files.map((file, index) => ({ id: `f${index}`, name: file.name })) }
          : { datesNeeded: [{ name: "a.md", effectiveDate: "2025-01-01", reviewBy: null }] },
      ),
    );
    const a = actions({ createUpload });
    mount(sources(), a, { initialUploadOpen: true });
    addFiles([md("a.md"), md("b.md")]);
    await tick(0);
    const question = screen.getByRole("alert");
    expect(question).toHaveTextContent("1 file replaces a document that has dates");
    expect(question).toHaveTextContent("a.mdEffective 1 Jan 2025, no review date");
    expect(question).toHaveTextContent("Replace clears them unless you set new ones above.");
    expect(screen.getAllByText("Waiting for your answer")).toHaveLength(2);
    expect(a.putFile).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: button }));
    await tick(0);
    expect(createUpload).toHaveBeenCalledTimes(2);
    expect(createUpload.mock.calls[1]![0]).toEqual({ ...createUpload.mock.calls[0]![0], replacedDates: choice });
    expect(a.putFile).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: button })).not.toBeInTheDocument();
    expect(screen.queryByText("Waiting for your answer")).not.toBeInTheDocument();
  });

  it("takes new dates while it asks, sends them with the answer, then fixes them", async () => {
    const createUpload = vi.fn(async (request: UploadRequest) =>
      ok<UploadResponse>(
        request.replacedDates
          ? { batchId: "b1", files: [{ id: "f0", name: "a.md" }] }
          : { datesNeeded: [{ name: "a.md", effectiveDate: "2025-01-01", reviewBy: null }] },
      ),
    );
    mount(sources(), actions({ createUpload }), { initialUploadOpen: true });
    addFiles([md("a.md")]);
    await tick(0);
    setDate("Effective", "2026-03-01");
    fireEvent.click(screen.getByRole("button", { name: "Replace dates" }));
    await tick(0);
    expect(createUpload.mock.calls[1]![0]).toEqual({
      ...createUpload.mock.calls[0]![0],
      dates: { effectiveDate: "2026-03-01", reviewBy: null },
      replacedDates: "replace",
    });
    expect(screen.getByLabelText("Effective")).toBeDisabled();
  });

  it("asks about each batch in turn when more files are added before the answer", async () => {
    const createUpload = vi.fn(async (request: UploadRequest) =>
      ok<UploadResponse>(
        request.replacedDates
          ? { batchId: `b-${request.files[0]!.name}`, files: [{ id: "f0", name: request.files[0]!.name }] }
          : { datesNeeded: [{ name: request.files[0]!.name, effectiveDate: "2025-01-01", reviewBy: null }] },
      ),
    );
    mount(sources(), actions({ createUpload }), { initialUploadOpen: true });
    addFiles([md("a.md")]);
    await tick(0);
    addFiles([md("b.md")]);
    await tick(0);
    expect(screen.getByRole("alert")).toHaveTextContent("a.md");
    fireEvent.click(screen.getByRole("button", { name: "Keep dates" }));
    await tick(0);
    expect(screen.getByRole("alert")).toHaveTextContent("b.md");
    fireEvent.click(screen.getByRole("button", { name: "Replace dates" }));
    await tick(0);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(createUpload.mock.calls.map(([request]) => [request.files[0]!.name, request.replacedDates])).toEqual([
      ["a.md", undefined],
      ["b.md", undefined],
      ["a.md", "keep"],
      ["b.md", "replace"],
    ]);
  });

  it("starts nothing while a date is half typed", async () => {
    const a = actions();
    mount(sources(), a, { initialUploadOpen: true });
    // jsdom has no half-typed state, so the input reports itself invalid as a browser's does.
    (screen.getByLabelText("Effective") as HTMLInputElement).setCustomValidity("incomplete");
    addFiles([md("a.md")]);
    await tick(0);
    expect(screen.getByRole("alert")).toHaveTextContent("Finish or clear the date you started, then try again.");
    expect(a.createUpload).not.toHaveBeenCalled();
  });

  it("fails the files when the request itself rejects, so they can be removed and tried again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const a = actions({ createUpload: vi.fn(async () => Promise.reject(new Error("offline"))) });
    mount(sources(), a, { initialUploadOpen: true });
    addFiles([md("a.md")]);
    await tick(0);
    expect(screen.getByRole("button", { name: "Remove a.md" })).toBeInTheDocument();
    expect(screen.getByLabelText("Effective")).toBeEnabled();
  });

  it("marks a file failed when its upload is refused and still sends the others", async () => {
    const putFile = vi.fn(async (_b: string, fileId: string) =>
      fileId === "f0" ? { ok: false as const, message: "The request is invalid." } : { ok: true as const },
    );
    const a = actions({ putFile, uploadStatus: vi.fn(async () => ok<UploadStatus>({ batchId: "b1", files: [{ id: "f1", name: "b.md", stage: "ready" }] })) });
    mount(sources(), a, { initialUploadOpen: true });
    addFiles([md("a.md"), md("b.md")]);
    await tick(1000);
    expect(putFile).toHaveBeenCalledTimes(2);
    expect(screen.getByText("The request is invalid.")).toBeInTheDocument();
  });

  it("offers Sign in when the session ended before an upload could start", async () => {
    mount(sources(), actions({ createUpload: vi.fn(async () => signedOut) }), { initialUploadOpen: true });
    addFiles([md("a.md")]);
    await tick(0);
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });

  it("rejects an unsupported file inline and never uploads it", async () => {
    const a = actions();
    mount(sources(), a, { initialUploadOpen: true });
    addFiles([new File(["x"], "archive.zip")]);
    await tick(0);
    expect(screen.getByRole("alert")).toHaveTextContent("archive.zip: unsupported file type");
    expect(a.createUpload).not.toHaveBeenCalled();
  });

  it("waits for a department before uploading, then sends the chosen readers", async () => {
    const a = actions();
    mount(sources(), a, { initialUploadOpen: true });
    fireEvent.click(screen.getByRole("radio", { name: "Departments" }));
    addFiles([md("a.md")]);
    await tick(0);
    expect(a.createUpload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "HR" }));
    await tick(0);
    expect(a.createUpload).toHaveBeenCalledOnce();
    expect((a.createUpload as ReturnType<typeof vi.fn>).mock.calls[0][0].readers).toEqual({ kind: "departments", names: ["hr"] });
  });

  it("stops polling when the dialog is cancelled", async () => {
    const a = actions({ uploadStatus: vi.fn(async () => ok<UploadStatus>({ batchId: "b1", files: [{ id: "f0", name: "a.md", stage: "embedding" }] })) });
    mount(sources(), a, { initialUploadOpen: true });
    addFiles([md("a.md")]);
    await tick(1000);
    const calls = (a.uploadStatus as ReturnType<typeof vi.fn>).mock.calls.length;
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0]);
    await tick(5000);
    expect((a.uploadStatus as ReturnType<typeof vi.fn>).mock.calls.length).toBe(calls);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("locks the readers once a file has started and shows them on the row", async () => {
    const a = actions();
    mount(sources(), a, { initialUploadOpen: true });
    addFiles([md("a.md")]);
    await tick(0);
    expect(screen.getByRole("radio", { name: "Departments" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: "Roles" })).toBeDisabled();
    expect(within(screen.getByRole("list", { name: "Files" })).getByText(/Everyone/)).toBeInTheDocument();
  });

  it("locks department chips after the first batch starts", async () => {
    mount(sources(), actions(), { initialUploadOpen: true });
    fireEvent.click(screen.getByRole("radio", { name: "Departments" }));
    fireEvent.click(screen.getByRole("button", { name: "HR" }));
    addFiles([md("a.md")]);
    await tick(0);
    expect(screen.getByRole("button", { name: "Legal" })).toBeDisabled();
    expect(within(screen.getByRole("list", { name: "Files" })).getByText(/HR/)).toBeInTheDocument();
  });

  it("keeps polling a file's status after a call that never reached the server", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const uploadStatus = vi.fn<SourcesActions["uploadStatus"]>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue(ok<UploadStatus>({ batchId: "b1", files: [{ id: "f0", name: "a.md", stage: "ready" }] }));
    mount(sources(), actions({ uploadStatus }));
    fireEvent.click(screen.getByRole("button", { name: "Upload documents" }));
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [new File(["x"], "a.md")] } });
    await tick(0);
    await tick(3000);
    expect(uploadStatus).toHaveBeenCalledTimes(2);
    expect(within(screen.getByRole("dialog")).getByText("Ready")).toBeInTheDocument();
  });

  it("keeps the readers locked and the file working when status polls fail", async () => {
    const uploadStatus = vi.fn(async () => fail("Couldn't read the upload status."));
    mount(sources(), actions({ uploadStatus }), { initialUploadOpen: true });
    addFiles([md("a.md")]);
    await tick(5000);
    expect(uploadStatus.mock.calls.length).toBeGreaterThanOrEqual(3);
    // The server may still be indexing the file with these readers.
    expect(screen.getByRole("radio", { name: "Departments" })).toBeDisabled();
    expect(screen.getByText("Status unavailable, check Sources")).toBeInTheDocument();
    expect(screen.queryByText("Couldn't read the upload status.")).not.toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Files" })).queryByText("Failed")).not.toBeInTheDocument();
  });

  it("clears the status note once a poll succeeds again", async () => {
    let calls = 0;
    const uploadStatus = vi.fn(async () => {
      calls += 1;
      return calls <= 3
        ? fail("Couldn't read the upload status.")
        : ok<UploadStatus>({ batchId: "b1", files: [{ id: "f0", name: "a.md", stage: "embedding" }] });
    });
    mount(sources(), actions({ uploadStatus }), { initialUploadOpen: true });
    addFiles([md("a.md")]);
    await tick(3000);
    expect(screen.getByText("Status unavailable, check Sources")).toBeInTheDocument();
    await tick(1000);
    expect(screen.queryByText("Status unavailable, check Sources")).not.toBeInTheDocument();
    expect(screen.getByText("Embedding")).toBeInTheDocument();
  });

  it("keeps the readers locked when a refused transfer may still have reached the draft", async () => {
    const putFile = vi.fn(async () => ({ ok: false as const, message: "The file couldn't be uploaded. Check your connection." }));
    mount(sources(), actions({ putFile }), { initialUploadOpen: true });
    addFiles([md("a.md")]);
    await tick(1000);
    expect(screen.getByText("The file couldn't be uploaded. Check your connection.")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Departments" })).toBeDisabled();
  });

  it("releases the readers once the server reports the only file failed", async () => {
    const uploadStatus = vi.fn(async () =>
      ok<UploadStatus>({ batchId: "b1", files: [{ id: "f0", name: "a.md", stage: "failed", errorMessage: "This file is empty." }] }),
    );
    mount(sources(), actions({ uploadStatus }), { initialUploadOpen: true });
    addFiles([md("a.md")]);
    await tick(1000);
    expect(screen.getByText("This file is empty.")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Departments" })).toBeEnabled();
  });

  it("keeps sending the remaining files after the dialog is closed, then reloads", async () => {
    let releaseFirst: () => void = () => undefined;
    const putFile = vi.fn((_b: string, fileId: string) =>
      fileId === "f0"
        ? new Promise<{ ok: true }>((resolve) => { releaseFirst = () => resolve({ ok: true }); })
        : Promise.resolve({ ok: true as const }),
    );
    const a = actions({ putFile });
    mount(sources(), a, { initialUploadOpen: true });
    addFiles([md("a.md"), md("b.md")]);
    await tick(0);
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0]);
    const loads = (a.loadSources as ReturnType<typeof vi.fn>).mock.calls.length;
    await act(async () => releaseFirst());
    await tick(0);
    expect(putFile).toHaveBeenCalledTimes(2);
    expect((a.loadSources as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(loads);
  });

  it("rejects an empty file, a repeated name (any case) and the 26th file inline", async () => {
    const a = actions();
    mount(sources(), a, { initialUploadOpen: true });
    addFiles([new File([], "empty.md"), md("Notes.md"), md("notes.MD")]);
    await tick(0);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("empty.md: the file is empty");
    expect(alert).toHaveTextContent("notes.MD: a file with this name is already in the list");
    expect((a.createUpload as ReturnType<typeof vi.fn>).mock.calls[0][0].files.map((f: { name: string }) => f.name)).toEqual(["Notes.md"]);
    cleanup();
    const b = actions();
    mount(sources(), b, { initialUploadOpen: true });
    addFiles(Array.from({ length: 26 }, (_, i) => md(`f${i}.md`)));
    await tick(0);
    expect(screen.getByRole("alert")).toHaveTextContent("f25.md: at most 25 files at a time");
    expect((b.createUpload as ReturnType<typeof vi.fn>).mock.calls[0][0].files).toHaveLength(25);
  });

  it("lets a failed row be removed so the rest can be added", async () => {
    const putFile = vi.fn(async (_b: string, fileId: string) =>
      fileId === "f0" ? { ok: false as const, message: "Upload refused." } : { ok: true as const },
    );
    const a = actions({
      putFile,
      uploadStatus: vi.fn(async () => ok<UploadStatus>({ batchId: "b1", files: [{ id: "f1", name: "b.md", stage: "ready" }] })),
    });
    mount(sources(), a, { initialUploadOpen: true });
    addFiles([md("a.md"), md("b.md")]);
    await tick(1000);
    expect(screen.getByRole("button", { name: "Add to draft" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Remove a.md" }));
    expect(screen.queryByText("a.md")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add to draft" })).toBeEnabled();
  });

  it("stops polling a stuck file after a cap and says it is still processing", async () => {
    const uploadStatus = vi.fn(async () => ok<UploadStatus>({ batchId: "b1", files: [{ id: "f0", name: "a.md", stage: "embedding" }] }));
    mount(sources(), actions({ uploadStatus }), { initialUploadOpen: true });
    addFiles([md("a.md")]);
    await tick(UPLOAD_MAX_POLLS * 1000 + 5000);
    const calls = uploadStatus.mock.calls.length;
    expect(calls).toBeLessThanOrEqual(UPLOAD_MAX_POLLS);
    expect(screen.getByText("Still processing, check Sources")).toBeInTheDocument();
    await tick(10_000);
    expect(uploadStatus.mock.calls.length).toBe(calls);
  });
});

const changeable = (over: Partial<SourcesResponse> = {}) =>
  sources({
    documents: [
      { id: "d1", title: "Leave Policy", fileName: "leave-policy.md", department: "hr", readers: { kind: "everyone", names: [] }, chunks: 4, updatedAt: NOW, effectiveDate: null, reviewBy: null, status: "active", changeable: true },
      { id: "d2", title: "Expenses", fileName: "expenses.pdf", department: "finance", readers: { kind: "departments", names: ["finance"] }, chunks: 6, updatedAt: NOW, effectiveDate: null, reviewBy: null, status: "active", changeable: true },
      { id: "d3", title: "Runbook", fileName: "docs/runbook.md", department: "engineering", readers: { kind: "everyone", names: [] }, chunks: 3, updatedAt: NOW, effectiveDate: null, reviewBy: null, status: "active", source: "brightwell/handbook" },
      { id: "d4", title: "Bonus Plan", fileName: "bonus.md", department: "hr", readers: { kind: "roles", names: ["hr_manager"] }, chunks: 2, updatedAt: NOW, effectiveDate: null, reviewBy: null, status: "active", changeable: true, pendingChange: "readers" },
    ],
    ...over,
  });

const checksLagged = () =>
  sources({
    draft: {
      id: "g-7d19a4e0",
      kind: "upload",
      state: "checks_failed",
      revision: 1,
      embeddedChunks: 58,
      totalChunks: 58,
      documents: 2,
      removed: 0,
      changed: 0,
      failedFiles: 0,
      checks: { reconciled: false, aclLeaks: 0, liveRecall: null, titleSearch: null, errorCode: "RECONCILIATION_FAILED" },
      canRerunChecks: true,
    },
  });

/** Opens Past generations in the generation card. */
function openPast(): HTMLElement {
  fireEvent.click(screen.getByRole("button", { name: /^Past generations/ }));
  return screen.getByRole("region", { name: "Past generations" });
}

function rowOf(title: string): HTMLElement {
  return screen.getByText(title).closest("tr") as HTMLElement;
}

describe("SourcesWorkspace admin changes", () => {
  it("offers Re-run checks only when the checks failed on index lag, and runs them without a rebuild", async () => {
    const a = actions({ loadSources: vi.fn(async () => ok(checksLagged())) });
    mount(checksLagged(), a);
    expect(screen.getByText("The search index hadn't caught up with the draft. Run the checks again.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Re-run checks" }));
    await tick(0);
    expect(a.rerunChecks).toHaveBeenCalledWith("g-7d19a4e0");
    expect(a.reindex).not.toHaveBeenCalled();
    cleanup();
    mount(passed(), actions());
    expect(screen.queryByRole("button", { name: "Re-run checks" })).not.toBeInTheDocument();
  });

  it("offers row actions only on documents an admin can change, and labels a pending change", () => {
    mount(changeable(), actions());
    expect(within(rowOf("Leave Policy")).getByRole("button", { name: "Delete Leave Policy" })).toBeInTheDocument();
    expect(within(rowOf("Leave Policy")).getByRole("button", { name: "Edit readers and dates of Leave Policy" })).toBeInTheDocument();
    // Synced: changed where it came from, not here.
    // (Its title still opens the reader; only the change actions are left out.)
    expect(within(rowOf("Runbook")).queryByRole("button", { name: /^(Delete|Edit readers)/ })).not.toBeInTheDocument();
    // Already changed in the open draft.
    // (Its title still opens the reader; only the change actions are left out.)
    expect(within(rowOf("Bonus Plan")).queryByRole("button", { name: /^(Delete|Edit readers)/ })).not.toBeInTheDocument();
    expect(within(rowOf("Bonus Plan")).getByText("New readers or dates in the draft")).toBeInTheDocument();
  });

  it("asks before deleting a document and sends only the confirmed one", async () => {
    const a = actions();
    mount(changeable(), a);
    fireEvent.click(screen.getByRole("button", { name: "Delete Leave Policy" }));
    const dialog = screen.getByRole("alertdialog", { name: "Delete document" });
    expect(dialog).toHaveTextContent("Leave Policy is removed in a draft. Readers keep it until you promote the draft.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await tick(0);
    expect(a.removeDocument).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Delete Expenses" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }));
    await tick(0);
    expect(a.removeDocument).toHaveBeenCalledExactlyOnceWith("d2");
    expect(a.loadSources).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("changes readers through the dialog, starting from the current ones", async () => {
    const a = actions();
    mount(changeable(), a);
    fireEvent.click(screen.getByRole("button", { name: "Edit readers and dates of Expenses" }));
    const dialog = screen.getByRole("dialog", { name: "Edit readers and dates of Expenses" });
    expect(within(dialog).getByRole("radio", { name: "Departments" })).toBeChecked();
    expect(within(dialog).getByRole("button", { name: "Finance" })).toHaveAttribute("aria-pressed", "true");
    // Same readers: nothing to save.
    expect(within(dialog).getByRole("button", { name: "Save changes" })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "HR" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await tick(0);
    expect(a.setDocumentReaders).toHaveBeenCalledExactlyOnceWith("d2", { kind: "departments", names: ["finance", "hr"] }, undefined);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the readers dialog open with Brain's refusal", async () => {
    const a = actions({ setDocumentReaders: vi.fn(async () => fail("A re-index draft is open. Promote or discard it first.")) });
    mount(changeable(), a);
    fireEvent.click(screen.getByRole("button", { name: "Edit readers and dates of Leave Policy" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: "Roles" }));
    expect(within(dialog).getByRole("button", { name: "Save changes" })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Managers" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await tick(0);
    expect(a.setDocumentReaders).toHaveBeenCalledWith("d1", { kind: "roles", names: ["manager"] }, undefined);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("A re-index draft is open.");
  });

  const past = {
    id: "g-old",
    promotedAt: Date.UTC(2026, 8, 1),
    replacedAt: Date.UTC(2026, 8, 6),
    emptied: false,
    documents: 60,
    chunks: 750,
    promotedBy: "Jordan Ellis",
    comesBack: 0,
    readersChanged: 0,
  };

  it.each([
    [0, 0, "live 1 Sep 2026 to 6 Sep 2026. The current generation stays"],
    [1, 1, "6 Sep 2026. 1 document deleted since then comes back. 1 document gets its old readers back. The current"],
    [3, 2, "6 Sep 2026. 3 documents deleted since then come back. 2 documents get their old readers back. The current"],
  ])("says what a rollback undoes: %i deleted, %i with changed readers", (comesBack, readersChanged, text) => {
    mount(sources({ pastGenerations: [{ ...past, comesBack, readersChanged }] }), actions());
    fireEvent.click(within(openPast()).getByRole("button", { name: "Roll back" }));
    expect(screen.getByRole("alertdialog", { name: "Roll back" })).toHaveTextContent(text);
  });

  it("lists past generations without ids and rolls back once confirmed", async () => {
    const a = actions();
    mount(sources({ pastGenerations: [past] }), a);
    const list = openPast();
    expect(list).toHaveTextContent("Live 1 Sep 2026 to 6 Sep 2026");
    expect(list).toHaveTextContent("60 documents · 750 chunks · promoted by Jordan Ellis");
    expect(list).not.toHaveTextContent("g-old");
    fireEvent.click(within(list).getByRole("button", { name: "Roll back" }));
    const dialog = screen.getByRole("alertdialog", { name: "Roll back" });
    expect(dialog).toHaveTextContent("Readers switch back to the generation that was live 1 Sep 2026 to 6 Sep 2026.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Roll back" }));
    await tick(0);
    expect(a.rollback).toHaveBeenCalledExactlyOnceWith("g-old");
  });

  it("keeps the line of one that was emptied, and says it can't be rolled back to instead of offering it", () => {
    mount(sources({ pastGenerations: [past, { ...past, id: "g-older", emptied: true, documents: 41, chunks: 0 }] }), actions());
    const [kept, emptied] = within(openPast()).getAllByRole("listitem");
    expect(within(kept).getByRole("button", { name: "Roll back" })).toBeEnabled();
    expect(emptied).toHaveTextContent("Live 1 Sep 2026 to 6 Sep 202641 documents · promoted by Jordan EllisCan't be rolled back to any more");
    expect(within(emptied).queryByRole("button")).not.toBeInTheDocument();
  });

  it("reads the list again when a roll back is refused, so one that was emptied meanwhile loses its button", async () => {
    const a = actions({
      rollback: vi.fn(async () => fail("This generation is too old: its documents were deleted to save space.")),
      loadSources: vi.fn(async () => ok(sources({ pastGenerations: [{ ...past, emptied: true, chunks: 0 }] }))),
    });
    mount(sources({ pastGenerations: [past] }), a);
    const list = openPast();
    fireEvent.click(within(list).getByRole("button", { name: "Roll back" }));
    fireEvent.click(within(screen.getByRole("alertdialog", { name: "Roll back" })).getByRole("button", { name: "Roll back" }));
    await tick(0);
    expect(screen.getByRole("alert")).toHaveTextContent("This generation is too old");
    expect(list).toHaveTextContent("Can't be rolled back to any more");
    expect(within(list).queryByRole("button", { name: "Roll back" })).not.toBeInTheDocument();
  });

  it("explains an open draft instead of rolling back", async () => {
    const a = actions();
    mount({ ...passed(), pastGenerations: [past] }, a);
    fireEvent.click(within(openPast()).getByRole("button", { name: "Roll back" }));
    const dialog = screen.getByRole("alertdialog", { name: "A draft is open" });
    expect(within(dialog).queryByRole("button", { name: "Roll back" })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await tick(0);
    expect(a.rollback).not.toHaveBeenCalled();
  });

  it("shows past drafts and syncs with their outcome and error code", () => {
    mount(
      sources({
        history: {
          drafts: [
            { id: "g-a", kind: "upload", createdAt: NOW, closedAt: NOW, outcome: "discarded", errorCode: "DISCARDED", checksErrorCode: "ACL_LEAK" },
            { id: "g-b", kind: "reindex", createdAt: NOW, closedAt: NOW, outcome: "promoted", errorCode: null, checksErrorCode: null },
          ],
          syncs: [
            { id: "s-1", provider: "github", name: "brightwell/handbook", status: "failed", errorCode: "TOKEN_REJECTED", errorItem: null, skipped: 0, createdAt: NOW, finishedAt: NOW },
            { id: "s-2", provider: "drive", name: "Policies", status: "failed", errorCode: "FOLDER_TRASHED", errorItem: null, skipped: 0, createdAt: NOW, finishedAt: NOW },
            { id: "s-3", provider: "drive", name: "Contracts", status: "failed", errorCode: "FOLDER_NOT_SHARED", errorItem: null, skipped: 0, createdAt: NOW, finishedAt: NOW },
          ],
        },
      }),
      actions(),
    );
    const drafts = screen.getByRole("region", { name: "Past drafts" });
    expect(within(drafts).getByText("Discarded")).toBeInTheDocument();
    expect(within(drafts).getByText("ACL_LEAK")).toBeInTheDocument();
    expect(within(drafts).getByText("Re-index")).toBeInTheDocument();
    expect(within(drafts).getByText("Promoted")).toBeInTheDocument();
    const syncs = screen.getByRole("region", { name: "Past syncs" });
    expect(syncs).toHaveTextContent("brightwell/handbook");
    expect(syncs).toHaveTextContent("GitHub rejected the token.");
    expect(within(syncs).getByText("TOKEN_REJECTED")).toBeInTheDocument();
    expect(syncs).toHaveTextContent("Policies");
    expect(syncs).toHaveTextContent("This folder is in the trash in Google Drive. Nothing was removed.");
    // Settings has the address this one asks to share with; Past syncs doesn't.
    expect(syncs).toHaveTextContent("Settings, Connectors shows the address to share it with again.");
    expect(syncs).not.toHaveTextContent("the address above");
  });
});
