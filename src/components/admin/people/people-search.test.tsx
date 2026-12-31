import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PeopleResponse, PersonView } from "@/lib/contracts/people";

import { PeopleWorkspace, type PeopleActions } from "./people-workspace";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/shell/shell-context", () => ({ useShell: () => ({ navigate: vi.fn() }) }));

function person(index: number, name = `Person ${index}`): PersonView {
  return { id: `p${index}`, name, email: `p${index}@brightwell.example`, role: "member", roles: ["standard"], departments: ["support"], readableDocuments: 3, lastActive: null, removedAt: null, self: false };
}

const page = (people: PersonView[], matched = people.length, total = 120): PeopleResponse => ({
  people,
  matched,
  total,
  enabledTotal: total,
  adminTotal: 2,
  activeDocuments: 62,
});

// A few rows stand for a page: role queries over a 50-row table took seconds on a busy machine.
const first = page(Array.from({ length: 3 }, (_, index) => person(index)), 120);
const actions = {} as PeopleActions;
const screenFor = (people: PeopleResponse) => (
  <PeopleWorkspace actions={actions} groups={{ groups: [] }} invites={{ invites: [] }} people={people} />
);

/** Each request the list made, answered by hand so the tests decide the order. */
let requests: { url: URL; signal: AbortSignal; answer: (body: PeopleResponse) => void; fail: (status?: number) => void }[];

beforeEach(() => {
  vi.useFakeTimers();
  requests = [];
  vi.stubGlobal("fetch", (url: string, init: { signal: AbortSignal }) =>
    new Promise((resolve) => {
      requests.push({
        url: new URL(url, "http://app.test"),
        signal: init.signal,
        answer: (body) => resolve(Response.json(body)),
        fail: (status = 503) => resolve(new Response("no", { status })),
      });
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function type(text: string) {
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: text } });
  await act(() => vi.advanceTimersByTimeAsync(150));
}

async function answer(index: number, body: PeopleResponse) {
  await act(async () => {
    requests[index]!.answer(body);
    await vi.advanceTimersByTimeAsync(0);
  });
}

describe("People search and paging", () => {
  it("shows the first page, then loads the next on request", async () => {
    render(screenFor(first));
    expect(screen.getByText("Showing 3 of 120. Search to find anyone else.")).toBeInTheDocument();
    expect(requests).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(requests[0]!.url.search).toBe("?q=&offset=3");
    await answer(0, page([person(3), person(4)], 120));
    expect(screen.getByText("Showing 5 of 120. Search to find anyone else.")).toBeInTheDocument();
    expect(screen.getByText("Person 4")).toBeInTheDocument();
  });

  it("doesn't get stuck on repeats when someone joins between two pages", async () => {
    render(screenFor({ ...first, matched: 4 }));
    const loadMore = () => fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    loadMore();
    // Someone sorting first joined: every row moved down one, so the next page opens with one already shown.
    await answer(0, page([person(2), person(3)], 7));
    expect(screen.getByText("Showing 4 of 7. Search to find anyone else.")).toBeInTheDocument();
    loadMore();
    expect(requests[1]!.url.search).toBe("?q=&offset=5");
    await answer(1, page([person(4), person(5)], 7));
    // The one who joined sorts before what's loaded. No page is left, so nothing offers one.
    expect(screen.getByText("Showing 6 of 7. Search to find anyone else.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("offers Load more again after a search cuts a page load off", async () => {
    render(screenFor(first));
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await type("za");
    expect(requests[0]!.signal.aborted).toBe(true);
    await type("");
    expect(screen.getByRole("button", { name: "Load more" })).toBeEnabled();
  });

  it("finds someone past the first page, and drops an answer to an older search", async () => {
    render(screenFor(first));
    await type("za");
    await type("zara");
    expect(requests.map((request) => request.url.searchParams.get("q"))).toEqual(["za", "zara"]);
    expect(requests[0]!.signal.aborted).toBe(true);
    await answer(1, page([person(90, "Zara Quill")]));
    await answer(0, page([person(91, "Zack Stale")]));
    expect(screen.getByText("Zara Quill")).toBeInTheDocument();
    expect(screen.queryByText("Zack Stale")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("refetches the search on show after the screen reloads, so a changed row reads right", async () => {
    const view = render(screenFor(first));
    await type("zara");
    await answer(0, page([person(90, "Zara Quill")]));
    view.rerender(screenFor({ ...first }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(requests[1]!.url.searchParams.get("q")).toBe("zara");
    // The old rows stay until the new ones land.
    expect(screen.getByText("Zara Quill")).toBeInTheDocument();
    await answer(1, page([{ ...person(90, "Zara Quill"), role: "admin" }]));
    expect(screen.getByRole("cell", { name: "Admin" })).toBeInTheDocument();
  });

  it("shows the newer first page when the screen is read again behind a cached one", () => {
    const view = render(screenFor(first));
    view.rerender(screenFor(page([person(0, "Renamed Person"), person(1)], 2, 2)));
    expect(screen.getByText("Renamed Person")).toBeInTheDocument();
    expect(screen.queryByText("Person 2")).toBeNull();
    expect(requests).toHaveLength(0);
  });

  it("offers Sign in when the session ended, for a search and for the next page", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(screenFor(first));
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await act(async () => {
      requests[0]!.fail(401);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    await type("nobody");
    await act(async () => {
      requests[1]!.fail(401);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Your session has ended. Sign in to continue.");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry search" })).toBeNull();
  });

  it("says when no one matches, and offers a retry when the search fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(screenFor(first));
    await type("nobody");
    await act(async () => {
      requests[0]!.fail();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load people. Try again.");
    fireEvent.click(screen.getByRole("button", { name: "Retry search" }));
    await act(() => vi.advanceTimersByTimeAsync(150));
    await answer(1, page([]));
    expect(screen.getByRole("status")).toHaveTextContent('No one matches "nobody"');
    fireEvent.click(screen.getByRole("button", { name: "Show everyone" }));
    expect(screen.getByText("Person 0")).toBeInTheDocument();
  });

  it("asks the server for the admins, alone and with a search, so one past the first page shows", async () => {
    render(screenFor(first));
    fireEvent.click(screen.getByRole("radio", { name: /Admins\s*2/ }));
    await act(() => vi.advanceTimersByTimeAsync(150));
    expect(requests[0]!.url.search).toBe("?q=&offset=0&role=admin");
    await answer(0, page([{ ...person(90, "Zara Quill"), role: "admin" }, { ...person(91, "Ada Lane"), role: "admin" }]));
    expect(screen.getByText("Zara Quill")).toBeInTheDocument();
    expect(screen.queryByText("Person 0")).not.toBeInTheDocument();
    await type("ada");
    expect(requests[1]!.url.search).toBe("?q=ada&offset=0&role=admin");
    // Back to everyone needs no request: the first page is here already.
    await type("");
    fireEvent.click(screen.getByRole("radio", { name: "Everyone" }));
    expect(screen.getByText("Person 0")).toBeInTheDocument();
  });
});
