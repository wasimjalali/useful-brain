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
  draftAnswer: vi.fn(async () =>
    actionSuccess({
      title: "Parking in Dublin",
      body: "The Dublin office has [Fill in: number of spaces] spaces [1]. Ask [Fill in: who to ask] for a permit.",
      sources: [
        {
          documentId: "d-9",
          title: "Dublin Office Guide",
          section: "Getting here",
          text: "Spaces are given out by the front desk.",
          readers: { kind: "departments" as const, names: ["operations"] },
        },
      ],
      askers: [
        { roles: ["standard"], departments: ["operations"] },
        { roles: ["standard"], departments: ["engineering"] },
      ],
    }),
  ),
  addAnswer: vi.fn(async () => actionSuccess({ ok: true as const, generationId: "g-1", documentId: "upl-1" })),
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
    expect(within(rows[0]).getByRole("button", { name: "Write the answer: Is there parking?" })).toBeEnabled();
    fireEvent.keyDown(within(rows[0]).getByRole("button", { name: "More for: Is there parking?" }), { key: "Enter" });
    expect(screen.getByRole("menuitem", { name: "Add document" })).toHaveAttribute(
      "href",
      "/admin/sources?upload=1&question=Is+there+parking%3F",
    );
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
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

describe("Write the answer", () => {
  const write = (title = parking.title) => fireEvent.click(screen.getByRole("button", { name: `Write the answer: ${title}` }));
  const answerBox = () => screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Answer" });
  const save = () => screen.getByRole("button", { name: "Add to draft" });

  it("drafts, starts on the first blank, and adds nothing until every blank is filled", async () => {
    const a = actions();
    render(<ToFixWorkspace actions={a} view={view()} />);
    write();
    expect(screen.getByRole("status")).toHaveTextContent("Drafting from documents you can read");
    const box = await answerBox();
    expect(a.draftAnswer).toHaveBeenCalledExactlyOnceWith({ question: "Is there parking?", askedAfter: "Where is the Dublin office?" });
    expect(box).toHaveFocus();
    expect(box.value.slice(box.selectionStart, box.selectionEnd)).toBe("[Fill in: number of spaces]");
    expect(save()).toBeDisabled();

    fireEvent.click(within(screen.getByRole("list", { name: "Blanks" })).getByRole("button", { name: "who to ask" }));
    expect(box.value.slice(box.selectionStart, box.selectionEnd)).toBe("[Fill in: who to ask]");

    fireEvent.change(box, { target: { value: "The Dublin office has 12 spaces [1]. Ask the front desk for a permit." } });
    expect(screen.queryByRole("list", { name: "Blanks" })).toBeNull();
    fireEvent.click(save());
    expect(await screen.findByText("Parking in Dublin is in the draft. People can read it once you promote it.")).toHaveFocus();
    expect(a.addAnswer).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        question: "Is there parking?",
        title: "Parking in Dublin",
        readers: { kind: "departments", names: ["operations"] },
        dates: { effectiveDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), reviewBy: expect.stringMatching(/^\d{4}-/) },
      }),
    );
    expect(screen.queryByText("Is there parking?")).toBeNull();
  });

  it("starts with the source's readers, says how many who asked it reaches, and warns when others could read it", async () => {
    render(<ToFixWorkspace actions={actions()} view={view()} />);
    write();
    await answerBox();
    expect(screen.getByText("1 of the 2 people who asked can read it.")).toBeInTheDocument();
    expect(screen.queryByRole("note")).toBeNull();
    fireEvent.mouseDown(screen.getByRole("radio", { name: "Everyone" }));
    fireEvent.click(screen.getByRole("radio", { name: "Everyone" }));
    expect(screen.getByText("All 2 people who asked can read it.")).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent(
      "These readers include people who can't read Dublin Office Guide. Check the answer gives nothing away.",
    );
  });

  it("keeps what was written when the window closes, and says why when adding is refused", async () => {
    const a = actions({ addAnswer: vi.fn(async () => failed()) });
    render(<ToFixWorkspace actions={a} view={view()} />);
    write();
    fireEvent.change(await answerBox(), { target: { value: "There are 12 spaces." } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    write();
    expect(await answerBox()).toHaveValue("There are 12 spaces.");
    expect(a.draftAnswer).toHaveBeenCalledOnce();
    fireEvent.click(save());
    expect(await screen.findByRole("alert")).toHaveTextContent("The open draft already changes this document.");
    expect(await answerBox()).toHaveValue("There are 12 spaces.");
  });

  it("lets the admin write it alone, or ask again, when no draft can be made", async () => {
    const good = actions().draftAnswer;
    const draftAnswer = vi.fn(good).mockResolvedValueOnce(failed());
    render(<ToFixWorkspace actions={actions({ draftAnswer })} view={view()} />);
    write(gym.title);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't draft this one. Write it yourself or try again.");
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Is there a gym?");
    expect(await answerBox()).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByDisplayValue("Parking in Dublin")).toBeInTheDocument();
  });
});
