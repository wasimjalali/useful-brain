import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { OverdueRowView, QuestionRowView, ToFixView } from "@/lib/contracts/to-fix-view";
import { actionFailure, actionSuccess, AppError } from "@/lib/rag/app-errors";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/components/chat/evidence/document-panel", () => ({
  DocumentPanel: ({ title }: { title: string }) => <aside aria-label="Document">{title}</aside>,
}));

import { ToFixWorkspace, type ToFixActions } from "./to-fix-workspace";

const parking: QuestionRowView = {
  kind: "question",
  id: "q-1",
  title: "Is there parking?",
  wordings: ["Is there parking?", "is there PARKING?"],
  askedAfter: ["Where is the Dublin office?"],
  requestIds: ["dr-1", "dr-2"],
  requestsLabel: "2 people sent a request",
  through: 42,
  problem: "No answer",
  meta: "3 people · 2 requests · today",
};
const gym: QuestionRowView = {
  ...parking,
  id: "q-2",
  title: "Is there a gym?",
  wordings: ["Is there a gym?"],
  askedAfter: [],
  requestIds: [],
  meta: "1 person · yesterday",
};
const checklist: OverdueRowView = {
  kind: "overdue",
  id: "d-1",
  documentId: "d-1",
  title: "Vendor Checklist",
  problem: "Review overdue",
  meta: "Review by 1 Sep 2026",
};
const view = (over: Partial<ToFixView> = {}): ToFixView => ({
  rows: [parking, gym, checklist],
  waiting: [],
  draftOpen: false,
  canAct: true,
  ...over,
});
const actions = (over: Partial<ToFixActions> = {}): ToFixActions => ({
  closeQuestion: vi.fn(async () => actionSuccess({ closed: true })),
  stillCorrect: vi.fn(async () =>
    actionSuccess({ ok: true as const, generationId: "g-1", actionId: "da-1", dates: { effectiveDate: null, reviewBy: "2027-12-23" } }),
  ),
  ...over,
});
const failed = () => actionFailure(new AppError("VALIDATION_FAILED", "The open draft already changes this document.", false), {
  code: "INTERNAL_ERROR", message: "", retryable: true,
});
const more = (title: string, item: string) => {
  fireEvent.keyDown(screen.getByRole("button", { name: `More for: ${title}` }), { key: "Enter" });
  fireEvent.click(screen.getByRole("menuitem", { name: item }));
};

beforeEach(() => refresh.mockClear());

describe("ToFixWorkspace", () => {
  it("gives each problem one next step, and says what's wrong and who it affects", () => {
    render(<ToFixWorkspace actions={actions()} view={view()} />);
    const rows = within(screen.getByRole("list", { name: "To fix" })).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("Is there parking?Asked after: Where is the Dublin office?No answer · 3 people · 2 requests · today");
    expect(within(rows[0]).getByRole("link", { name: "Add document for: Is there parking?" })).toHaveAttribute(
      "href",
      "/admin/sources?upload=1&question=Is+there+parking%3F",
    );
    expect(within(rows[2]).getByRole("button", { name: "Still correct: Vendor Checklist" })).toBeEnabled();
  });

  it("Still correct saves at once, takes the row away and moves focus to the new date", async () => {
    const a = actions();
    render(<ToFixWorkspace actions={a} view={view()} />);
    fireEvent.click(screen.getByRole("button", { name: "Still correct: Vendor Checklist" }));
    const notice = await screen.findByText("Vendor Checklist is due again on 23 Dec 2027, once you promote the draft.");
    expect(a.stillCorrect).toHaveBeenCalledExactlyOnceWith("d-1");
    await waitFor(() => expect(notice).toHaveFocus());
    expect(screen.queryByRole("button", { name: "Vendor Checklist" })).toBeNull();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("keeps the row and says why when it's refused", async () => {
    render(<ToFixWorkspace actions={actions({ stillCorrect: vi.fn(async () => failed()) })} view={view()} />);
    fireEvent.click(screen.getByRole("button", { name: "Still correct: Vendor Checklist" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The open draft already changes this document.");
    expect(screen.getByRole("button", { name: "Vendor Checklist" })).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("opens an overdue document beside the list, to read before saying it's correct", () => {
    render(<ToFixWorkspace actions={actions()} view={view()} />);
    fireEvent.click(screen.getByRole("button", { name: "Vendor Checklist" }));
    expect(screen.getByRole("complementary", { name: "Document" })).toHaveTextContent("Vendor Checklist");
  });

  it("resolves exactly the requests on screen, through a window that shows every wording", async () => {
    const a = actions();
    render(<ToFixWorkspace actions={a} view={view({ draftOpen: true })} />);
    more(parking.title, "Resolve request");
    const dialog = screen.getByRole("dialog", { name: "Resolve request" });
    expect(within(within(dialog).getByRole("list", { name: "What people asked" })).getAllByRole("listitem")).toHaveLength(2);
    expect(within(dialog).getByRole("note")).toHaveTextContent("A draft is open.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark answered" }));
    expect(await screen.findByText("Answered. The 2 people who sent a request see it in Library.")).toBeInTheDocument();
    expect(a.closeQuestion).toHaveBeenCalledExactlyOnceWith({
      question: "Is there parking?", requestIds: ["dr-1", "dr-2"], outcome: "answered", through: 42,
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Is there parking?")).toBeNull();
  });

  it("keeps the window open with the reason when resolving fails, and says when another admin was first", async () => {
    const closeQuestion = vi.fn().mockResolvedValueOnce(failed()).mockResolvedValueOnce(actionSuccess({ closed: false }));
    render(<ToFixWorkspace actions={actions({ closeQuestion })} view={view()} />);
    more(parking.title, "Resolve request");
    fireEvent.click(screen.getByRole("button", { name: "Decline request" }));
    expect(await within(screen.getByRole("dialog")).findByRole("alert")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Decline request" }));
    expect(await screen.findByText("Another admin already closed this one.")).toBeInTheDocument();
  });

  it("dismisses a question nobody sent a request for, without telling anyone", async () => {
    const a = actions();
    render(<ToFixWorkspace actions={a} view={view()} />);
    more(gym.title, "Dismiss");
    expect(await screen.findByText("Dismissed. It comes back if someone asks again.")).toBeInTheDocument();
    expect(a.closeQuestion).toHaveBeenCalledExactlyOnceWith({
      question: "Is there a gym?", requestIds: [], outcome: "dismissed", through: 42,
    });
  });

  it("shows a fresh row again after new data, and what waits in the draft apart with nothing left to do", async () => {
    const { rerender } = render(<ToFixWorkspace actions={actions()} view={view()} />);
    more(gym.title, "Dismiss");
    await waitFor(() => expect(screen.queryByText("Is there a gym?")).toBeNull());
    rerender(<ToFixWorkspace actions={actions()} view={view({ rows: [gym], waiting: [parking] })} />);
    expect(screen.getByText("Is there a gym?")).toBeInTheDocument();
    const waiting = screen.getByRole("region", { name: "Waiting in the draft" });
    expect(within(waiting).getByText("Is there parking?")).toBeInTheDocument();
    expect(within(waiting).queryByRole("button")).toBeNull();
    expect(within(waiting).getByRole("link", { name: "Open sources" })).toHaveAttribute("href", "/admin/sources");
  });

  it("says so when there's nothing to fix, and offers no step in the read-only demo", () => {
    const { rerender } = render(<ToFixWorkspace actions={actions()} view={view({ rows: [] })} />);
    expect(screen.getByText("Nothing to fix")).toBeInTheDocument();
    rerender(<ToFixWorkspace actions={actions()} view={view({ rows: [parking], canAct: false })} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
