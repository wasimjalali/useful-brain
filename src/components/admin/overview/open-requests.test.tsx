import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { OpenRequestsView } from "@/lib/contracts/admin-insights-view";
import { actionFailure, actionSuccess, AppError } from "@/lib/rag/app-errors";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
const resolveRequestsAction = vi.fn();
vi.mock("@/app/admin-insights-actions", () => ({
  resolveRequestsAction: (input: unknown) => resolveRequestsAction(input),
}));

import { OpenRequests } from "./open-requests";

const parking = {
  requestIds: ["dr-1", "dr-2"],
  question: "Is there parking?",
  wordings: ["Is there parking?", "is there PARKING?"],
  askedAfter: ["Where is the Dublin office?"],
  meta: "2 people asked, last today",
};
const gym = { requestIds: ["dr-3"], question: "Gym", wordings: ["Gym"], askedAfter: [], meta: "1 person asked, today" };
const view = (over: Partial<OpenRequestsView> = {}): OpenRequestsView => ({
  items: [parking, gym],
  draftOpen: false,
  canResolve: true,
  ...over,
});
const openDialog = (question = parking.question) => {
  const button = screen.getByRole("button", { name: `Resolve request: ${question}` });
  button.focus();
  fireEvent.click(button);
  return screen.getByRole("dialog", { name: "Resolve request" });
};

beforeEach(() => {
  refresh.mockClear();
  resolveRequestsAction.mockReset();
});

describe("OpenRequests", () => {
  it("resolves exactly the requests on screen, takes the row away and moves focus to what happened", async () => {
    resolveRequestsAction.mockResolvedValue(actionSuccess({ resolved: 2 }));
    render(<OpenRequests requests={view()} />);
    const dialog = openDialog();
    const listed = (name: string) =>
      within(within(dialog).getByRole("list", { name })).getAllByRole("listitem").map((item) => item.textContent);
    expect(listed("What people asked")).toEqual(parking.wordings);
    expect(listed("Asked after")).toEqual(["Asked after: Where is the Dublin office?"]);
    expect(within(dialog).queryByRole("note")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark answered" }));

    const notice = await screen.findByText("Answered. The 2 people who asked see it in Library.");
    expect(resolveRequestsAction.mock.calls).toEqual([[{ ids: ["dr-1", "dr-2"], outcome: "answered" }]]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Is there parking?")).toBeNull();
    expect(screen.getByText("Gym")).toBeInTheDocument();
    await waitFor(() => expect(notice).toHaveFocus());
    expect(refresh).toHaveBeenCalled();
  });

  it("a double click sends one outcome, and a request someone else resolved says so", async () => {
    let finish: (value: unknown) => void = () => {};
    resolveRequestsAction.mockReturnValue(new Promise((done) => (finish = done)));
    render(<OpenRequests requests={view()} />);
    const decline = within(openDialog("Gym")).getByRole("button", { name: "Decline request" });
    fireEvent.click(decline);
    fireEvent.click(decline);
    // It stays open while the outcome is being saved.
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    finish(actionSuccess({ resolved: 0 }));
    expect(await screen.findByText("Another admin already resolved this request.")).toBeInTheDocument();
    expect(resolveRequestsAction.mock.calls).toEqual([[{ ids: ["dr-3"], outcome: "declined" }]]);
  });

  it("warns in the dialog while a draft is open", () => {
    render(<OpenRequests requests={view({ draftOpen: true })} />);
    expect(within(openDialog()).getByRole("note")).toHaveTextContent("aren't live until it's promoted");
  });

  it("keeps the dialog and the row when the outcome can't be saved", async () => {
    resolveRequestsAction.mockResolvedValue(actionFailure(new AppError("INTERNAL_ERROR", "x", true)));
    render(<OpenRequests requests={view()} />);
    fireEvent.click(within(openDialog()).getByRole("button", { name: "Mark answered" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't save the outcome. Try again.");
    expect(screen.getByRole("button", { name: "Mark answered" })).toBeEnabled();
  });

  it("offers no Resolve in the demo, and says when none are open", () => {
    const { rerender } = render(<OpenRequests requests={view({ canResolve: false })} />);
    expect(screen.queryByRole("button", { name: /^Resolve/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Add document for: Gym" })).toBeInTheDocument();
    rerender(<OpenRequests requests={view({ items: [] })} />);
    expect(screen.getByText("None open")).toBeInTheDocument();
  });
});
