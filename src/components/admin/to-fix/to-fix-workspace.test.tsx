import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { RecentChangesResponse, SuggestFixResponse, ToFixConflict } from "@/lib/contracts/to-fix";
import type { ConflictRowView, OverdueRowView, QuestionRowView, ToFixView } from "@/lib/contracts/to-fix-view";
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
  document: null,
  step: "answer",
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
const meals: QuestionRowView = {
  ...parking,
  id: "q-3",
  title: "What's the meal limit?",
  wordings: ["What's the meal limit?"],
  askedAfter: [],
  requestIds: [],
  document: { id: "d-7", title: "Travel Policy" },
  step: "fix",
  problem: "Marked outdated",
  meta: "4 people · Travel Policy · today",
};
const checklist: OverdueRowView = {
  kind: "overdue",
  id: "d-1",
  documentId: "d-1",
  title: "Vendor Checklist",
  problem: "Review overdue",
  meta: "Review by 1 Sep 2026",
  canConfirm: true,
};
const view = (over: Partial<ToFixView> = {}): ToFixView => ({
  rows: [parking, gym, checklist],
  waiting: [],
  draftOpen: false,
  canAct: true,
  ...over,
});
const LIMIT = { scope: "person" as const, opensAt: Date.now() + 3_600_000 };
const ADDED = { ok: true as const, generationId: "g-1", documentId: "upl-1" };
const suggestion = (over: Partial<SuggestFixResponse> = {}): SuggestFixResponse => ({
  document: { id: "d-7", title: "Travel Policy", fileName: "travel.md" },
  version: "v1",
  route: "edit",
  section: "Meals",
  before: "The limit is $60.",
  at: 120,
  after: "The limit is [Fill in: new limit].",
  sources: [
    { documentId: "d-8", title: "2027 Rates", section: "Meals", text: "Meal limits went up.", readers: { kind: "everyone", names: [] } },
  ],
  tooWide: [],
  ...over,
});
const changed = (count = 3): RecentChangesResponse => ({
  people: 4,
  changes: [
    { fileId: "uf-1", documentId: "d-5", title: "Dublin Office Guide", fileName: "dublin.md", liveAt: null, readable: 3 },
    { fileId: "uf-2", documentId: "d-7", title: "Travel Policy", fileName: "travel.pdf", liveAt: Date.UTC(2026, 11, 22), readable: 4 },
    { fileId: "uf-3", documentId: "d-8", title: "Close Calendar", fileName: "close.xlsx", liveAt: Date.UTC(2026, 11, 21), readable: 0 },
    ...Array.from({ length: 9 }, (_, n) => ({ fileId: `uf-x${n}`, documentId: `d-x${n}`, title: `Guide ${n}`, fileName: `g${n}.md`, liveAt: null, readable: 4 })),
  ].slice(0, count),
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
      restricted: [
        { title: "Dublin Office Guide", readers: { kind: "departments" as const, names: ["operations"] } },
        // Read, not cited: a title or a blank could still give it away.
        { title: "Lease Terms", readers: { kind: "departments" as const, names: ["operations"] } },
      ],
      askers: [
        { roles: ["standard"], departments: ["operations"] },
        { roles: ["standard"], departments: ["engineering"] },
      ],
    }),
  ),
  addAnswer: vi.fn(async () => actionSuccess(ADDED)),
  suggestFix: vi.fn(async () => actionSuccess(suggestion())),
  addFix: vi.fn(async () => actionSuccess(ADDED)),
  replaceDocument: vi.fn(async () => actionSuccess({ ...ADDED, batchId: "ub-1", fileId: "uf-1" })),
  putFile: vi.fn(async () => ({ ok: true as const })),
  notAConflict: vi.fn(async () => actionSuccess({ ok: true as const })),
  recentChanges: vi.fn(async () => actionSuccess(changed())),
  markFixed: vi.fn(async () => actionSuccess({ ok: true as const, live: false })),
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

  it("offers no Still correct on a document from a connected source", () => {
    render(<ToFixWorkspace actions={actions()} view={view({ rows: [{ ...checklist, canConfirm: false }] })} />);
    expect(screen.getByText("Vendor Checklist")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Still correct: Vendor Checklist" })).toBeNull();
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
    await waitFor(() => expect(box.value.slice(box.selectionStart, box.selectionEnd)).toBe("[Fill in: number of spaces]"));
    expect(box).toHaveFocus();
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

  it("adds nothing while the title has a blank", async () => {
    render(<ToFixWorkspace actions={actions()} view={view()} />);
    write();
    fireEvent.change(await answerBox(), { target: { value: "There are 12 spaces." } });
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Parking in [Fill in the city]" } });
    expect(save()).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Parking in Dublin" } });
    expect(save()).toBeEnabled();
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
      "These readers include people who can't read Dublin Office Guide and Lease Terms. Check the answer gives nothing away.",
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

  it("says when today's questions are used up and when they're back, and drafts on the next press after that", async () => {
    const good = actions().draftAnswer;
    const draftAnswer = vi.fn(good).mockImplementationOnce(async () =>
      actionSuccess({ title: gym.title, body: "", sources: [], restricted: [], askers: [], overLimit: LIMIT }),
    );
    render(<ToFixWorkspace actions={actions({ draftAnswer })} view={view()} />);
    write(gym.title);
    expect(await screen.findByText(/^You've used your 200 questions for today\. Drafting is back (today|tomorrow) at \d\d:\d\d\. Write this one yourself\.$/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    write(gym.title);
    expect(await screen.findByDisplayValue("Parking in Dublin")).toBeInTheDocument();
    expect(screen.queryByText(/questions for today/)).toBeNull();
  });
});

describe("An ended session", () => {
  const signedOut = async () => actionFailure(new AppError("AUTH_REQUIRED", "Sign in to continue.", false), { code: "INTERNAL_ERROR", message: "", retryable: true });

  it("offers Sign in on the page and in a window, never only the words", async () => {
    render(<ToFixWorkspace actions={actions({ stillCorrect: signedOut, recentChanges: signedOut, suggestFix: signedOut })} view={view()} />);
    fireEvent.click(screen.getByRole("button", { name: /^Still correct/ }));
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
    more(gym.title, "Mark as fixed");
    expect(await within(await screen.findByRole("dialog")).findByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});

describe("Suggest a fix", () => {
  const open = () => fireEvent.click(screen.getByRole("button", { name: `Suggest a fix: ${meals.title}` }));
  const newWording = () => screen.findByRole<HTMLTextAreaElement>("textbox", { name: "New" });
  const show = (over: Partial<ToFixActions> = {}) => {
    const a = actions(over);
    render(<ToFixWorkspace actions={a} view={view({ rows: [meals, parking] })} />);
    return a;
  };
  const suggesting = (over: Partial<SuggestFixResponse>) => vi.fn(async () => actionSuccess(suggestion(over)));

  it("shows the old words beside the new with the evidence, and adds the change once every blank is filled", async () => {
    const a = show();
    open();
    const box = await newWording();
    expect(a.suggestFix).toHaveBeenCalledExactlyOnceWith({ question: meals.title, conflictId: null, documentId: "d-7" });
    expect(screen.getByText("The limit is $60.")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Evidence" })).getByRole("link", { name: "2027 Rates, opens in a new tab" })).toBeInTheDocument();
    await waitFor(() => expect(box.value.slice(box.selectionStart, box.selectionEnd)).toBe("[Fill in: new limit]"));
    const save = screen.getByRole("button", { name: "Add to draft" });
    expect(save).toBeDisabled();
    // The words the document already has aren't a change.
    fireEvent.change(box, { target: { value: "The limit is $60." } });
    expect(save).toBeDisabled();
    fireEvent.change(box, { target: { value: "The limit is $75." } });
    fireEvent.click(save);
    expect(await screen.findByText("Travel Policy is in the draft. People can read it once you promote it.")).toHaveFocus();
    expect(a.addFix).toHaveBeenCalledExactlyOnceWith({
      question: meals.title, conflictId: null, documentId: "d-7", version: "v1", at: 120, before: "The limit is $60.", after: "The limit is $75.", idempotencyKey: expect.any(String),
    });
    expect(screen.queryByText(meals.title)).toBeNull();
  });

  it("asks nothing about a blank the document already had", async () => {
    const template = "Dear [Fill in name], you start at 9.";
    show({ suggestFix: suggesting({ before: template, after: template }) });
    open();
    const box = await newWording();
    expect(screen.queryByRole("list", { name: "Blanks" })).toBeNull();
    fireEvent.change(box, { target: { value: "Dear [Fill in name], you start at 8." } });
    expect(screen.getByRole("button", { name: "Add to draft" })).toBeEnabled();
    fireEvent.change(box, { target: { value: "Dear [Fill in name], see [Fill in name]." } });
    expect(screen.getByRole("button", { name: "Add to draft" })).toBeDisabled();
    expect(within(screen.getByRole("list", { name: "Blanks" })).getAllByRole("button")).toHaveLength(1);
  });

  it("warns when the document's readers can't all read what the wording rests on", async () => {
    show({ suggestFix: suggesting({ tooWide: ["2027 Rates"] }) });
    open();
    await newWording();
    expect(screen.getByRole("note")).toHaveTextContent(
      "These readers include people who can't read 2027 Rates. Check the wording gives nothing away.",
    );
  });

  it("offers each question's other step in its menu, only when there's a document to fix", () => {
    show();
    fireEvent.keyDown(screen.getByRole("button", { name: `More for: ${parking.title}` }), { key: "Enter" });
    expect(screen.queryByRole("menuitem", { name: "Suggest a fix" })).toBeNull();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    more(meals.title, "Write the answer");
    expect(screen.getByRole("dialog", { name: "Write the answer" })).toBeInTheDocument();
  });

  it("offers a PDF's wording to copy and takes a corrected file, sent again under the same key when it didn't arrive", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    const putFile = vi
      .fn<ToFixActions["putFile"]>()
      .mockResolvedValueOnce({ ok: false, message: "The upload didn't finish. Try again." })
      .mockResolvedValue({ ok: true });
    const pdf = { document: { id: "d-7", title: "Travel Policy", fileName: "travel.pdf" }, route: "upload" as const };
    const a = show({ suggestFix: suggesting(pdf), putFile });
    open();
    await newWording();
    expect(screen.queryByRole("button", { name: "Add to draft" })).toBeNull();
    expect(screen.getByText("Correct travel.pdf and upload it. It keeps its readers and dates.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Copy wording" }));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledExactlyOnceWith("The limit is [Fill in: new limit].");
    vi.unstubAllGlobals();

    const file = new File(["%PDF-1.7"], "travel-v2.pdf", { type: "application/pdf" });
    const pick = () => fireEvent.change(screen.getByLabelText("Corrected file"), { target: { files: [file] } });
    pick();
    expect(await screen.findByRole("alert")).toHaveTextContent("The upload didn't finish. Try again.");
    pick();
    expect(await screen.findByText("Travel Policy is in the draft. People can read it once you promote it.")).toBeInTheDocument();
    const [first, again] = vi.mocked(a.replaceDocument).mock.calls.map(([input]) => input);
    expect(first).toMatchObject({ question: meals.title, documentId: "d-7", file: { name: "travel-v2.pdf", size: 8 } });
    expect(again).toEqual(first);
    expect(putFile).toHaveBeenLastCalledWith("ub-1", "uf-1", file);
  });

  it("only offers the wording for a document that's synced, and says where to change it", async () => {
    show({ suggestFix: suggesting({ route: "source", sources: [] }) });
    open();
    await newWording();
    expect(screen.getByText("Change it at its source and sync, then choose Mark as fixed so people hear back.")).toBeInTheDocument();
    expect(screen.getByText("No passage was found to back a change. Check it before you change it.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy wording" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add to draft|Upload/ })).toBeNull();
  });

  it("over a daily limit says only that, keeps wording written alone, and asks again on the next press if none was", async () => {
    const alone = suggestion({ sources: [], overLimit: LIMIT });
    const over = actionSuccess({ ...alone, after: alone.before });
    const a = show({ suggestFix: vi.fn(async () => actionSuccess(suggestion())).mockResolvedValueOnce(over).mockResolvedValueOnce(over) });
    const cancel = () => fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    open();
    expect(await screen.findByText(/^You've used your 200 questions for today\. Drafting is back .* Change the wording yourself\.$/)).toBeInTheDocument();
    expect(screen.queryByText(/No passage was found/)).toBeNull();
    cancel();
    open();
    await waitFor(() => expect(a.suggestFix).toHaveBeenCalledTimes(2));
    await act(async () => {});
    cancel();
    open();
    await waitFor(() => expect(screen.queryByText(/questions for today/)).toBeNull());
    expect(a.suggestFix).toHaveBeenCalledTimes(3);
  });

  it("over a daily limit, wording written alone survives closing the window", async () => {
    const alone = suggestion({ sources: [], overLimit: LIMIT });
    const a = show({ suggestFix: vi.fn(async () => actionSuccess({ ...alone, after: alone.before })) });
    open();
    fireEvent.change(await newWording(), { target: { value: "The limit is $75." } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    open();
    expect(await newWording()).toHaveValue("The limit is $75.");
    expect(screen.queryByText(/No passage was found/)).toBeNull();
    expect(a.suggestFix).toHaveBeenCalledOnce();
  });

  it("keeps the wording when it's refused, and asks again when no suggestion came", async () => {
    const good = actions().suggestFix;
    const a = show({ suggestFix: vi.fn(good).mockResolvedValueOnce(failed()), addFix: vi.fn(async () => failed()) });
    open();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't suggest a fix.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    fireEvent.change(await newWording(), { target: { value: "The limit is $75." } });
    fireEvent.click(screen.getByRole("button", { name: "Add to draft" }));
    // The window stays open while it saves.
    await waitFor(() => expect(screen.getByRole("button", { name: "Add to draft" })).toBeEnabled());
    expect(screen.getByRole("alert")).toHaveTextContent("The open draft already changes this document.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    open();
    expect(await newWording()).toHaveValue("The limit is $75.");
    expect(a.suggestFix).toHaveBeenCalledTimes(2);
  });
});

describe("answers that arrive late", () => {
  it("keeps the wording an admin edited when an earlier request for it answers after all", async () => {
    const answers: ((result: Awaited<ReturnType<ToFixActions["suggestFix"]>>) => void)[] = [];
    const a = actions({ suggestFix: vi.fn(() => new Promise<Awaited<ReturnType<ToFixActions["suggestFix"]>>>((resolve) => answers.push(resolve))) });
    render(<ToFixWorkspace actions={a} view={view({ rows: [meals] })} />);
    const open = () => fireEvent.click(screen.getByRole("button", { name: `Suggest a fix: ${meals.title}` }));
    open();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    open();
    await waitFor(() => expect(answers).toHaveLength(2));
    await act(async () => answers[1](actionSuccess(suggestion())));
    const box = await screen.findByRole("textbox", { name: "New" });
    fireEvent.change(box, { target: { value: "The limit is $80." } });
    await act(async () => answers[0](actionSuccess(suggestion({ after: "The limit is $1." }))));
    expect(box).toHaveValue("The limit is $80.");
  });

  it("stops offering another try once the admin is writing the answer, which it would replace", async () => {
    render(<ToFixWorkspace actions={actions({ draftAnswer: vi.fn(async () => failed()) })} view={view()} />);
    fireEvent.click(screen.getByRole("button", { name: `Write the answer: ${parking.title}` }));
    expect(await screen.findByRole("button", { name: "Try again" })).toBeVisible();
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Parking" } });
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Parking");
  });
});

describe("These documents disagree", () => {
  const side = (id: string, title: string, text: string, words: string): ToFixConflict["a"] => ({
    document: { id, title, fileName: `${id}.md`, synced: false, inDraft: false },
    effectiveDate: id === "d-1" ? "2026-01-01" : null,
    section: "Laptops",
    text,
    start: text.indexOf(words),
    end: text.indexOf(words) + words.length,
  });
  const row: ConflictRowView = {
    kind: "conflict",
    id: "cf-1",
    title: "Laptops replaced after 3 or 4 years",
    problem: "Documents disagree",
    meta: "IT Handbook and Budget Policy",
    conflict: {
      kind: "conflict",
      id: "cf-1",
      difference: "Laptops replaced after 3 or 4 years",
      a: side("d-1", "IT Handbook", "Every laptop is replaced after 3 years. Ask IT.", "after 3 years"),
      b: side("d-2", "Budget Policy", "Finance replaces laptops after 4 years.", "after 4 years"),
      people: 0,
      foundAt: 1,
    },
  };
  const compare = () => {
    fireEvent.click(screen.getByRole("button", { name: `Compare: ${row.title}` }));
    return screen.getByRole("dialog", { name: "These documents disagree" });
  };

  it("shows both passages with the words that clash, and puts the pair aside", async () => {
    const a = actions();
    render(<ToFixWorkspace actions={a} view={view({ rows: [row] })} />);
    const dialog = compare();
    expect([...dialog.querySelectorAll("mark")].map((mark) => mark.textContent)).toEqual(["after 3 years", "after 4 years"]);
    expect(within(dialog).getByRole("region", { name: "IT Handbook" })).toHaveTextContent("Laptops · Effective 1 Jan 2026");
    fireEvent.click(within(dialog).getByRole("button", { name: "Not a conflict" }));
    expect(await screen.findByText("Put aside. It comes back if either passage changes.")).toHaveFocus();
    expect(a.notAConflict).toHaveBeenCalledExactlyOnceWith("cf-1");
    expect(screen.queryByText(row.title)).toBeNull();
  });

  it("fixes the side the admin says is wrong, through the same window as any other fix", async () => {
    const a = actions();
    render(<ToFixWorkspace actions={a} view={view({ rows: [row] })} />);
    fireEvent.click(within(compare()).getByRole("button", { name: "Fix this one: Budget Policy" }));
    const box = await screen.findByRole("textbox", { name: "New" });
    const target = { documentId: "d-2", question: null, conflictId: "cf-1" };
    expect(a.suggestFix).toHaveBeenCalledExactlyOnceWith(target);
    fireEvent.change(box, { target: { value: "Finance replaces laptops after 3 years." } });
    fireEvent.click(screen.getByRole("button", { name: "Add to draft" }));
    expect(await screen.findByText("Budget Policy is in the draft. People can read it once you promote it.")).toBeInTheDocument();
    expect(a.addFix).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(target));
  });

  it("doesn't link evidence that's only in the draft: there's no live document to open", async () => {
    const source = { documentId: "d-1", title: "IT Handbook", section: "Laptops", text: "After 3 years.", readers: { kind: "everyone" as const, names: [] } };
    const a = actions({ suggestFix: vi.fn(async () => actionSuccess(suggestion({ sources: [{ ...source, inDraft: true }] }))) });
    render(<ToFixWorkspace actions={a} view={view({ rows: [row] })} />);
    fireEvent.click(within(compare()).getByRole("button", { name: "Fix this one: Budget Policy" }));
    await screen.findByRole("textbox", { name: "New" });
    expect(screen.getByText("IT Handbook")).toBeVisible();
    expect(screen.queryByRole("link", { name: /IT Handbook/ })).toBeNull();
  });

  it("keeps the window open with the reason when it can't be put aside", async () => {
    render(<ToFixWorkspace actions={actions({ notAConflict: vi.fn(async () => failed()) })} view={view({ rows: [row] })} />);
    fireEvent.click(within(compare()).getByRole("button", { name: "Not a conflict" }));
    expect(await within(screen.getByRole("dialog")).findByRole("alert")).toBeInTheDocument();
  });
});

it("gives focus back to a row's menu button when a window opened from it closes", async () => {
  render(<ToFixWorkspace actions={actions()} view={view()} />);
  const menu = screen.getByRole("button", { name: "More for: Is there parking?" });
  for (const [item, name] of [["Mark as fixed", "Mark as fixed"], ["Resolve request", "Resolve request"]]) {
    menu.focus();
    fireEvent.keyDown(menu, { key: "Enter" });
    const choice = screen.getByRole("menuitem", { name: item });
    choice.focus();
    fireEvent.click(choice);
    await screen.findByRole("dialog", { name });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(menu).toHaveFocus();
  }
});

describe("Mark as fixed", () => {
  const dialog = () => screen.getByRole("dialog", { name: "Mark as fixed" });
  const save = () => within(dialog()).getByRole("button", { name: "Mark as fixed" });

  it("lists what changed, with who it would tell, and says one of them answers the question", async () => {
    const a = actions();
    render(<ToFixWorkspace actions={a} view={view()} />);
    more("Is there parking?", "Mark as fixed");
    const draft = await screen.findByRole("radio", { name: "Dublin Office Guide" });
    expect(draft).toHaveAccessibleDescription("In the draft. 3 of the 4 people who asked can read it.");
    expect(a.recentChanges).toHaveBeenCalledExactlyOnceWith("Is there parking?");
    expect(screen.getByRole("radio", { name: "Travel Policy" })).toHaveAccessibleDescription("Live since 22 Dec 2026. All 4 people who asked can read it.");
    // It would tell nobody.
    expect(screen.getByRole("radio", { name: /^Close Calendar/ })).toBeDisabled();
    expect(save()).toBeDisabled();

    fireEvent.click(draft);
    fireEvent.click(save());
    expect(await screen.findByText("Marked as fixed. Whoever asked and can read Dublin Office Guide is told once the draft is live.")).toHaveFocus();
    expect(a.markFixed).toHaveBeenCalledExactlyOnceWith({ question: "Is there parking?", fileId: "uf-1" });
    expect(screen.queryByText("Is there parking?")).toBeNull();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("is the step when the draft already changes the document behind a bad answer, which starts picked", async () => {
    const a = actions({ markFixed: vi.fn(async () => actionSuccess({ ok: true as const, live: true })) });
    render(<ToFixWorkspace actions={a} view={view({ rows: [{ ...meals, step: "fixed" }] })} />);
    fireEvent.keyDown(screen.getByRole("button", { name: `More for: ${meals.title}` }), { key: "Enter" });
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Write the answer", "Add document", "Dismiss"]);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

    fireEvent.click(screen.getByRole("button", { name: `Mark as fixed: ${meals.title}` }));
    expect(await screen.findByRole("radio", { name: /^Travel Policy/ })).toBeChecked();
    fireEvent.click(save());
    expect(await screen.findByText("Marked as fixed. Whoever asked and can read Travel Policy is told in their Library.")).toBeInTheDocument();
  });

  it("finds a document by its title or file name when many changed", async () => {
    const a = actions({ recentChanges: vi.fn(async () => actionSuccess(changed(12))) });
    render(<ToFixWorkspace actions={a} view={view({ rows: [meals] })} />);
    more(meals.title, "Mark as fixed");
    expect(await screen.findByRole("radio", { name: "Travel Policy" })).toBeChecked();
    fireEvent.change(await screen.findByRole("searchbox", { name: "Find a document" }), { target: { value: "TRAVEL.pdf" } });
    expect(screen.getAllByRole("radio")).toHaveLength(1);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zebra" } });
    expect(screen.getByText("No document matches.")).toBeInTheDocument();
    // The picked one is out of sight, so Enter saves nothing.
    expect(save()).toBeDisabled();
    fireEvent.submit(save().closest("form")!);
    expect(a.markFixed).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
    expect(save()).toBeEnabled();
  });

  it("says what to do when nothing changed, and lets a failed load be tried again", async () => {
    const recentChanges = vi.fn<ToFixActions["recentChanges"]>(async () => actionSuccess(changed(0)));
    recentChanges.mockResolvedValueOnce(failed());
    render(<ToFixWorkspace actions={actions({ recentChanges })} view={view()} />);
    more("Is there parking?", "Mark as fixed");
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/^No document you can read has changed since this was last asked\./)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark as fixed" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the window open, says why and reads the list again when it's refused", async () => {
    const recentChanges = vi.fn(async () => actionSuccess(changed()));
    render(<ToFixWorkspace actions={actions({ recentChanges, markFixed: vi.fn(async () => failed()) })} view={view()} />);
    more("Is there parking?", "Mark as fixed");
    fireEvent.click(await screen.findByRole("radio", { name: /^Dublin/ }));
    fireEvent.click(save());
    // What was picked isn't offered any more.
    recentChanges.mockResolvedValue(actionSuccess({ people: 4, changes: changed().changes.slice(1) }));
    expect(await within(dialog()).findByRole("alert")).toHaveTextContent("The open draft already changes this document.");
    await waitFor(() => expect(screen.queryByRole("radio", { name: /^Dublin/ })).toBeNull());
    expect(within(dialog()).getByRole("alert")).toBeVisible();
    expect(save()).toBeDisabled();
  });
});

describe("a question answered since", () => {
  const answeredSince: QuestionRowView = { ...parking, step: "answered", problem: "Answered since" };

  it("offers Mark answered first, with the writing steps still in its menu, and does nothing by itself", async () => {
    const actions = { closeQuestion: vi.fn(async () => actionSuccess({ closed: true })) } as unknown as ToFixActions;
    render(<ToFixWorkspace actions={actions} view={view({ rows: [answeredSince] })} />);
    expect(screen.getByText("Answered since")).toBeInTheDocument();
    expect(actions.closeQuestion).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Mark answered: Is there parking?" }));
    });
    expect(actions.closeQuestion).toHaveBeenCalledWith({
      question: "Is there parking?",
      requestIds: ["dr-1", "dr-2"],
      outcome: "answered",
      through: 42,
    });
    expect(screen.getByRole("status")).toHaveTextContent("Answered. The 2 people who sent a request see it in Library.");
  });
});
