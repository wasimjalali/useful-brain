import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { hover } from "@/test/hover";

import type {
  ActiveGenerationView,
  DraftGenerationView,
  SourceRowView,
} from "@/lib/contracts/admin-manage-view";

import { GenerationCard } from "./generation-card";
import { SourcesTable } from "./sources-table";
import { SourcesView } from "./sources-view";

const active: ActiveGenerationView = {
  id: "g-c305cf57",
  promotedLabel: "6 Sep 2026",
  documents: 62,
  chunks: 787,
  retrieval: "Hybrid",
};

function card(draft: DraftGenerationView | null, extra: Partial<Parameters<typeof GenerationCard>[0]> = {}) {
  const onPromote = vi.fn();
  const onDiscard = vi.fn();
  const onRerunChecks = vi.fn();
  render(
    <GenerationCard
      active={active}
      draft={draft}
      onDiscard={onDiscard}
      onPromote={onPromote}
      onRerunChecks={onRerunChecks}
      onRollback={vi.fn()}
      {...extra}
    />,
  );
  return { onPromote, onDiscard, onRerunChecks };
}

describe("GenerationCard", () => {
  it("without a draft, says how many documents are live and folds the generation's facts into Details", () => {
    card(null);
    expect(screen.getByRole("heading", { name: /^\d+ documents live, updated / })).toBeInTheDocument();
    expect(screen.queryByText("g-c305cf57")).not.toBeInTheDocument();
    expect(screen.queryByText("787")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByText("g-c305cf57")).toBeInTheDocument();
    expect(screen.getByText("787")).toBeInTheDocument();
    expect(screen.getByText("Hybrid")).toBeInTheDocument();
  });

  it("building: its kind, progress, percent and a disabled Promote draft", () => {
    card({ state: "building", id: "g-7d19a4e0", label: "Re-index draft", embeddedChunks: 41, totalChunks: 58, summary: "Embedding 41 of 58 chunks · 2 documents · 1 failed" });
    expect(screen.getByRole("heading", { name: "Building a re-index draft" })).toBeInTheDocument();
    expect(screen.getByText("Embedding 41 of 58 chunks · 2 documents · 1 failed")).toBeInTheDocument();
    expect(screen.getByText("71%")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "71");
    expect(screen.getByRole("button", { name: "Promote draft" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Discard" })).toBeEnabled();
  });

  it("checking: says the checks are running, with no progress bar and nothing to promote yet", () => {
    card({ state: "checking", id: "g-1", summary: "2 documents, 58 chunks" });
    expect(screen.getByRole("status", { name: "Running checks" })).toBeInTheDocument();
    expect(screen.getByText("2 documents, 58 chunks")).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Promote draft" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Discard" })).toBeEnabled();
  });

  it("checking for long: says the checks try again, not that it takes 5 minutes", () => {
    card({ state: "checking", id: "g-1", summary: "2 documents, 58 chunks" });
    expect(screen.getByText(/usually within 5 minutes/)).toBeInTheDocument();
    cleanup();
    card({ state: "checking", id: "g-1", summary: "2 documents, 58 chunks", slow: true });
    expect(screen.getByText(/^This is taking longer than usual\. The checks try again by themselves/)).toBeInTheDocument();
    expect(screen.queryByText(/within 5 minutes/)).toBeNull();
  });

  it("building with nothing to embed has no progress bar", () => {
    card({ state: "building", id: "g-1", label: "Draft", embeddedChunks: 0, totalChunks: 0, summary: "1 deleted" });
    expect(screen.getByText("1 deleted")).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("checks passed: Discard and Promote draft fire their callbacks", () => {
    const { onPromote, onDiscard } = card({ state: "checks_passed", id: "g-7d19a4e0", summary: "2 documents, 58 chunks · reconciled" });
    expect(screen.getByRole("heading", { name: "A draft is ready to promote" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    fireEvent.click(screen.getByRole("button", { name: "Promote draft" }));
    expect(onDiscard).toHaveBeenCalledOnce();
    expect(onPromote).toHaveBeenCalledOnce();
  });

  it("checks passed with a warning: says it and still promotes", () => {
    card({ state: "checks_passed", id: "g-7d19a4e0", summary: "10 documents, 58 chunks", warning: "Searching by title missed one." });
    expect(screen.getByText("Searching by title missed one.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Promote draft" })).toBeEnabled();
  });

  it("checks failed: the reason in full and the way on; promote is disabled", () => {
    card({ state: "checks_failed", id: "g-2", summary: "ACL leaks 1", canRerun: false });
    expect(screen.getByRole("heading", { name: "The draft can't go live" })).toBeInTheDocument();
    expect(screen.getByText("ACL leaks 1")).toBeInTheDocument();
    expect(screen.getByText("Readers still see the live documents. Discard the draft, or change it and the checks run again.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Promote draft" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Discard" })).toBeEnabled();
  });

  it("paused: says checks are paused and blocks promotion", () => {
    card({ state: "paused", id: "g-3", summary: "Daily check limit reached" });
    expect(screen.getByRole("heading", { name: "The draft's checks are paused" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Promote draft" })).toBeDisabled();
  });

  it("disables both draft actions while a promote is in flight", () => {
    card({ state: "checks_passed", id: "g-4", summary: "ok" }, { busy: true });
    expect(screen.getByRole("button", { name: "Promote draft" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Discard" })).toBeDisabled();
  });
});

const rows: SourceRowView[] = [
  { id: "a", title: "Anti-Harassment Policy", fileName: "anti-harassment-policy.md", errorMessage: null, department: "HR", readers: "Everyone", chunks: 5, updatedLabel: "6 Sep 2026", status: "active", changeableReaders: null, dates: { effectiveDate: null, reviewBy: null }, reviewOverdue: false, pendingLabel: null },
  { id: "b", title: "brightwell-hub-release-notes-2026-q3-addendum-final-v4-signed (1).pdf", fileName: "x.pdf", errorMessage: "Could not read page 14: scanned image with no text layer", department: "Engineering", readers: "Engineering", chunks: null, updatedLabel: "7 Oct 2026", status: "failed", changeableReaders: null, dates: { effectiveDate: null, reviewBy: null }, reviewOverdue: false, pendingLabel: null },
  { id: "c", title: null, fileName: "salary-bands.pdf", errorMessage: null, department: "HR", readers: "Owner only", chunks: 9, updatedLabel: "1 Sep 2026", status: "active", changeableReaders: null, dates: { effectiveDate: null, reviewBy: null }, reviewOverdue: false, pendingLabel: null },
  { id: "d", title: "Holiday Calendar 2027", fileName: "holiday-calendar-2027.pdf", errorMessage: null, department: "HR", readers: "Everyone", chunks: 6, updatedLabel: "7 Oct 2026", status: "draft", changeableReaders: null, dates: { effectiveDate: null, reviewBy: null }, reviewOverdue: false, pendingLabel: null },
];

const rowActions = { busy: false, onChangeReaders: vi.fn(), onRemove: vi.fn(), onOpen: vi.fn(), openId: null };

describe("SourcesTable", () => {
  it("opens a synced document's original in Google Drive from its row, and only there", () => {
    const synced = { ...rows[0], title: "Leave policy", originalUrl: "https://docs.google.com/document/d/leave/edit" };
    render(<SourcesTable actions={rowActions} rows={[synced, rows[2]]} />);
    const link = screen.getByRole("link", { name: "Open Leave policy in Google Drive" });
    expect(link).toHaveAttribute("href", "https://docs.google.com/document/d/leave/edit");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });

  it("opens an active document's title in the reader; a private, failed or unread draft one has no button", () => {
    const onOpen = vi.fn();
    render(<SourcesTable actions={{ ...rowActions, onOpen, openId: "a" }} rows={rows} />);
    const open = screen.getByRole("button", { name: "Anti-Harassment Policy" });
    expect(open).toHaveAttribute("aria-current", "true");
    // The cell's own child, so the column stretches it: in a row of its own it would shrink to its words.
    expect(open.parentElement).toBe(open.closest("td"));
    fireEvent.click(open);
    expect(onOpen).toHaveBeenCalledWith(rows[0]);
    for (const name of ["Private document", "Holiday Calendar 2027", rows[1].title!]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });

  it("opens a draft file's title once it's been read, with its status beside it", () => {
    const onOpen = vi.fn();
    const draft = { ...rows[3], draftReady: true };
    render(<SourcesTable actions={{ ...rowActions, onOpen }} rows={[draft]} />);
    fireEvent.click(screen.getByRole("button", { name: "Holiday Calendar 2027" }));
    expect(onOpen).toHaveBeenCalledWith(draft);
    expect(screen.getByText("Draft")).toBeInTheDocument();
  });

  it("keeps focus on a title button while the pointer arms its hint", () => {
    render(<SourcesTable actions={rowActions} rows={rows} />);
    const button = screen.getByRole("button", { name: "Anti-Harassment Policy" });
    button.focus();
    hover(() => screen.getByText("Anti-Harassment Policy"));
    expect(screen.getByRole("button", { name: "Anti-Harassment Policy" })).toBe(button);
    expect(button).toHaveFocus();
  });

  it("gives up Department, Chunks and Updated, then Who can read, as the table narrows", () => {
    render(<SourcesTable actions={rowActions} rows={rows} />);
    const table = screen.getByRole("table", { name: "Documents" });
    expect(table).toHaveClass("@container");
    // Each compact column set has a track for exactly the columns left in view, header and rows alike.
    const left = (cells: HTMLElement[], ...hidden: string[]) =>
      cells.filter((cell) => !hidden.some((name) => cell.classList.contains(name)));
    const head = within(table).getAllByRole("columnheader");
    const row = within(screen.getByText("Anti-Harassment Policy").closest("tr") as HTMLElement).getAllByRole("cell");
    for (const cells of [head, row]) {
      expect(cells).toHaveLength(6);
      expect(left(cells, "@max-5xl:hidden")).toHaveLength(3);
      expect(left(cells, "@max-5xl:hidden", "@max-2xl:hidden")).toHaveLength(2);
    }
    expect(table.style.getPropertyValue("--table-cols-under-64rem").split(" ")).toHaveLength(3);
    expect(table.style.getPropertyValue("--table-cols-under-42rem").split(" ")).toHaveLength(2);
    expect(within(table).getByRole("columnheader", { name: "Who can read" })).toHaveClass("@max-2xl:hidden");
  });

  it("says Review overdue beside the file name or the pending change, and nothing on a document that isn't", () => {
    const [current] = rows;
    render(
      <SourcesTable
        actions={rowActions}
        rows={[
          current,
          { ...current, id: "o", title: "Old Policy", fileName: "old.md", reviewOverdue: true },
          { ...current, id: "p", title: "Edited Policy", reviewOverdue: true, pendingLabel: "New readers or dates in the draft" },
        ]}
      />,
    );
    const row = (title: string) => screen.getByText(title).closest("tr") as HTMLElement;
    expect(row("Old Policy")).toHaveTextContent("Review overdue · old.md");
    expect(row("Edited Policy")).toHaveTextContent("Review overdue · New readers or dates in the draft");
    expect(row(current.title!)).not.toHaveTextContent("Review overdue");
  });

  it("renders title, mono file name, a plain 0 for missing chunks, and a status only where it isn't Active", () => {
    render(<SourcesTable actions={rowActions} rows={rows} />);
    const row = screen.getByText("Anti-Harassment Policy").closest("tr") as HTMLElement;
    expect(within(row).getByText("anti-harassment-policy.md")).toBeInTheDocument();
    expect(screen.queryByText("Active")).toBeNull();
    expect(screen.getByText("Draft")).toBeInTheDocument();
    expect(screen.getByText("Failed")).toBeInTheDocument();
    const failed = screen.getByText("Failed").closest("tr") as HTMLElement;
    expect(within(failed).getByText("0")).toBeInTheDocument();
    expect(failed.textContent).not.toContain("\u2014");
  });

  it("failed rows show the error line instead of the file name, with a full tooltip on long titles", async () => {
    render(<SourcesTable actions={rowActions} rows={rows} />);
    expect(screen.getByText("Could not read page 14: scanned image with no text layer")).toBeInTheDocument();
    expect(screen.queryByText("x.pdf")).not.toBeInTheDocument();
    const long = "brightwell-hub-release-notes-2026-q3-addendum-final-v4-signed (1).pdf";
    hover(() => screen.getByText(long));
    expect(await screen.findByRole("tooltip")).toHaveTextContent(long);
  });

  it("private documents show Private document and never leak the title or file name", () => {
    render(<SourcesTable actions={rowActions} rows={rows} />);
    expect(screen.getByText("Private document")).toBeInTheDocument();
    expect(screen.queryByText("salary-bands.pdf")).not.toBeInTheDocument();
  });
});

describe("SourcesView", () => {
  function view(over: Partial<Parameters<typeof SourcesView>[0]> = {}) {
    const props = {
      active,
      draft: null,
      rows,
      counts: { all: 65, active: 62, draft: 2, failed: 1 },
      filter: "all" as const,
      query: "",
      onFilterChange: vi.fn(),
      onQueryChange: vi.fn(),
      onReindex: vi.fn(),
      onUpload: vi.fn(),
      onPromote: vi.fn(),
      onDiscard: vi.fn(),
      pastGenerations: [],
      draftHistory: [],
      syncHistory: [],
      onRerunChecks: vi.fn(),
      onChangeReaders: vi.fn(),
      onRemove: vi.fn(),
      onRollback: vi.fn(),
      onOpen: vi.fn(),
      openId: null,
      ...over,
    };
    render(<SourcesView {...props} />);
    return props;
  }

  it("header copy and actions", () => {
    const p = view();
    expect(screen.getByRole("heading", { name: "Sources" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Re-index" }));
    fireEvent.click(screen.getByRole("button", { name: "Upload documents" }));
    expect(p.onReindex).toHaveBeenCalledOnce();
    expect(p.onUpload).toHaveBeenCalledOnce();
  });

  it("the filter shows the statuses there are, with counts, and reports the chosen one", () => {
    const p = view();
    expect(screen.getByRole("radio", { name: /^All\s*65$/ })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("radio", { name: /^Failed\s*1$/ }));
    expect(p.onFilterChange).toHaveBeenCalledWith("failed");
  });

  it("has no filter while every document is live, and leaves out a status nothing has", () => {
    view({ counts: { all: 62, active: 62, draft: 0, failed: 0 } });
    expect(screen.queryByRole("radiogroup", { name: "Filter by status" })).toBeNull();
    cleanup();
    view({ counts: { all: 63, active: 62, draft: 1, failed: 0 } });
    expect(screen.getAllByRole("radio").map((radio) => radio.textContent)).toEqual(["All63", "Active62", "Draft1"]);
    cleanup();
    // The picked one stays when its last document leaves it.
    view({ counts: { all: 62, active: 62, draft: 0, failed: 0 }, filter: "draft", rows: [] });
    expect(screen.getByRole("radio", { name: /Draft\s*0/ })).toBeChecked();
    expect(screen.getByRole("status")).toHaveTextContent("No draft documents");
  });

  it("a search with no match says so and offers every document back", () => {
    const p = view({ rows: [], query: "zzz" });
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent('No documents match "zzz"');
    fireEvent.click(screen.getByRole("button", { name: "Show all documents" }));
    expect(p.onQueryChange).toHaveBeenCalledWith("");
    expect(p.onFilterChange).toHaveBeenCalledWith("all");
  });

  it("search reports the query", () => {
    const p = view();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search documents and file names" }), { target: { value: "leave" } });
    expect(p.onQueryChange).toHaveBeenCalledWith("leave");
  });
});

describe("GenerationCard with a draft", () => {
  it.each(["building", "checking", "paused"] as const)("says readers keep the live documents while %s", (state) => {
    card({ state, id: "g-1", label: "Draft", embeddedChunks: 0, totalChunks: 0, summary: "s" } as DraftGenerationView);
    expect(document.body.textContent).not.toMatch(/active generation/i);
  });
});
