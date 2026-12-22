import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  CitedPassageView,
  ReaderDocumentView,
  RetrievedPassageView,
  SourceRefView,
} from "@/lib/contracts/chat-view";

import { AnswerText } from "../answer/answer-text";
import { SourcesRow } from "../answer/sources-row";
import { CitationLinkProvider, type CitationKey } from "./citation-link";
import { DocumentReader, readerCitations, sectionIndex } from "./document-reader";
import { ReaderIndex } from "./reader-index";
import { EvidencePanel } from "./evidence-panel";

const sources: SourceRefView[] = [
  { n: 1, document: "Parental Leave Policy", section: "Paid Leave Duration" },
  { n: 2, document: "Parental Leave Policy", section: "Overview and Eligibility" },
];

const cited: CitedPassageView[] = [
  {
    n: 1,
    chunkId: "bw_hr_parental_leave_policy:c02",
    document: "Parental Leave Policy",
    section: "Paid Leave Duration",
    text: "Eligible employees receive sixteen weeks of fully paid leave.",
    highlights: [{ start: 19, end: 60 }],
  },
  {
    n: 2,
    chunkId: "bw_hr_parental_leave_policy:c01",
    document: "Parental Leave Policy",
    section: "Overview and Eligibility",
    text: "Eligibility starts after six months of continuous service.",
    highlights: [{ start: 0, end: 11 }],
  },
];

const retrieved: RetrievedPassageView[] = [
  { rank: 1, chunkId: "bw_hr_parental_leave_policy:c02", documentId: "bw_hr_parental_leave_policy", document: "Parental Leave Policy", section: "Paid Leave Duration", cited: true },
  { rank: 2, chunkId: "bw_hr_parental_leave_policy:c01", documentId: "bw_hr_parental_leave_policy", document: "Parental Leave Policy", section: "Overview and Eligibility", cited: true },
  { rank: 3, chunkId: "bw_hr_employee_handbook:c07", documentId: "bw_hr_employee_handbook", document: "Employee Handbook", section: "Time Away from Work", cited: false },
];

const adminRows: RetrievedPassageView[] = retrieved.map((row, index) => ({ ...row, rerankScore: [0.991, 0.974, 0.388][index] }));

function Harness({
  isAdmin = false,
  onOpen = vi.fn(),
  onOpenRetrieved = vi.fn(),
  onCite = vi.fn(),
  current = null,
}: {
  isAdmin?: boolean;
  onOpen?: (n: number) => void;
  onOpenRetrieved?: (row: RetrievedPassageView) => void;
  onCite?: (key: CitationKey) => void;
  current?: CitationKey | null;
}) {
  return (
    <CitationLinkProvider current={current} onOpen={onCite}>
      <AnswerText
        paragraphs={[{ text: "Sixteen weeks [1]. After six months [2].", citations: [1, 2] }]}
      />
      <SourcesRow sources={sources} />
      <EvidencePanel
        cited={cited}
        generation="g-c305cf57"
        isAdmin={isAdmin}
        onClose={() => {}}
        onOpenDocument={onOpen}
        onOpenRetrieved={onOpenRetrieved}
        retrievalMode="Keyword search"
        retrieved={isAdmin ? adminRows : retrieved}
      />
    </CitationLinkProvider>
  );
}

function passageRow(n: number) {
  return document.querySelector(`[data-passage="${n}"]`) as HTMLElement;
}

describe("linked citation hover", () => {
  it("hovering number 2 activates its source button and passage 2 only", () => {
    render(<Harness />);
    const chips = screen.getAllByRole("button", { name: "Citation 2" });
    fireEvent.mouseEnter(chips[0]);
    expect(chips[0]).toHaveAttribute("data-active", "true");
    expect(screen.getByRole("button", { name: /^Open citation 2/ })).toHaveAttribute("data-active", "true");
    expect(passageRow(2)).toHaveAttribute("data-active", "true");
    expect(passageRow(2).querySelector("mark")).toHaveAttribute("data-active", "true");
    expect(screen.getByRole("button", { name: /^Open citation 1/ })).not.toHaveAttribute("data-active");
    expect(passageRow(1)).not.toHaveAttribute("data-active");
    fireEvent.mouseLeave(chips[0]);
    expect(passageRow(2)).not.toHaveAttribute("data-active");
  });

  it("hovering a source's citation button activates the number and passage", () => {
    render(<Harness />);
    fireEvent.mouseEnter(screen.getByRole("button", { name: /^Open citation 1/ }));
    expect(screen.getAllByRole("button", { name: "Citation 1" })[0]).toHaveAttribute("data-active", "true");
    expect(passageRow(1)).toHaveAttribute("data-active", "true");
  });

  it("a click on a number, a source or a passage opens that citation", () => {
    const onCite = vi.fn();
    render(<Harness onCite={onCite} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Citation 1" })[0]);
    fireEvent.click(screen.getByRole("button", { name: /^Open citation 2/ }));
    fireEvent.click(screen.getByRole("button", { name: "Parental Leave Policy" }));
    expect(onCite.mock.calls.map(([key]) => key.n)).toEqual([1, 2, 1]);
  });

  it("the reader's citation stays active after the pointer leaves", () => {
    render(<Harness current={{ turnId: null, n: 1 }} />);
    const chip = screen.getAllByRole("button", { name: "Citation 1" })[0];
    fireEvent.mouseEnter(chip);
    fireEvent.mouseLeave(chip);
    expect(chip).toHaveAttribute("data-active", "true");
    expect(passageRow(1)).toHaveAttribute("data-active", "true");
    expect(screen.getByRole("group", { name: "Source: Parental Leave Policy" })).toHaveAttribute("data-active", "true");
    expect(passageRow(2)).not.toHaveAttribute("data-active");
  });

  it("scrolls the active passage into view", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    render(<Harness />);
    fireEvent.mouseEnter(screen.getAllByRole("button", { name: "Citation 2" })[0]);
    expect(scroll).toHaveBeenCalled();
  });
});

describe("EvidencePanel", () => {
  it("is a labelled complementary region: the cited passages, then what the search also read, collapsed", () => {
    const onOpenRetrieved = vi.fn();
    render(<Harness onOpenRetrieved={onOpenRetrieved} />);
    expect(screen.getByRole("complementary", { name: "Evidence" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Evidence" })).toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "Cited in this answer" })).toBeInTheDocument();
    const also = screen.getByRole("button", { name: /^Also read, not cited/ });
    expect(also).toHaveTextContent("1");
    expect(also).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Employee Handbook")).not.toBeInTheDocument();
    fireEvent.click(also);
    fireEvent.click(screen.getByRole("button", { name: /Employee Handbook/ }));
    expect(onOpenRetrieved).toHaveBeenCalledWith(expect.objectContaining({ documentId: "bw_hr_employee_handbook" }));
  });

  it("hides retrieval details, scores and ids from members", () => {
    render(<Harness />);
    expect(screen.queryByText("bw_hr_parental_leave_policy:c02")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Retrieval details/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Also read, not cited/ }));
    expect(screen.queryByText("0.39")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copy chunk ID" })).not.toBeInTheDocument();
  });

  it("gives admins collapsed retrieval details: a summary and a table of rank, passage, score, used and chunk id", () => {
    render(<Harness isAdmin />);
    const toggle = screen.getByRole("button", { name: /Retrieval details/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("table", { name: "Retrieved passages" })).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.getByText("Keyword search")).toBeInTheDocument();
    expect(screen.getByText("3 passages")).toBeInTheDocument();
    expect(screen.getByText("2 documents")).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Retrieved passages" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent))).toEqual([
      ["1", "Paid Leave DurationParental Leave Policy", "0.991", "Cited", ""],
      ["2", "Overview and EligibilityParental Leave Policy", "0.974", "Cited", ""],
      ["3", "Time Away from WorkEmployee Handbook", "0.388", "Read", ""],
    ]);
    expect(screen.getByText("Generation", { exact: false })).toHaveTextContent("g-c305cf57");
  });

  it("starts collapsed each time, even after an admin opened it", () => {
    const first = render(<Harness isAdmin />);
    fireEvent.click(screen.getByRole("button", { name: /Retrieval details/ }));
    first.unmount();
    render(<Harness isAdmin />);
    expect(screen.getByRole("button", { name: /Retrieval details/ })).toHaveAttribute("aria-expanded", "false");
  });

  it("copies the chunk id and shows Copied", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<Harness isAdmin />);
    fireEvent.click(screen.getByRole("button", { name: /Retrieval details/ }));
    fireEvent.click(screen.getAllByRole("button", { name: "Copy chunk ID" })[0]);
    expect(writeText).toHaveBeenCalledWith("bw_hr_parental_leave_policy:c02");
    expect(await screen.findByText("Copied")).toBeInTheDocument();
  });

  it("shows Copy failed, never Copied, when the clipboard rejects", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<Harness isAdmin />);
    fireEvent.click(screen.getByRole("button", { name: /Retrieval details/ }));
    fireEvent.click(screen.getAllByRole("button", { name: "Copy chunk ID" })[0]);
    expect(await screen.findByText("Copy failed")).toBeInTheDocument();
    expect(screen.queryByText("Copied")).toBeNull();
  });

  it("shows Copy failed when the clipboard API is missing or throws synchronously", () => {
    render(<Harness isAdmin />);
    fireEvent.click(screen.getByRole("button", { name: /Retrieval details/ }));
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    fireEvent.click(screen.getAllByRole("button", { name: "Copy chunk ID" })[0]);
    expect(screen.getByText("Copy failed")).toBeInTheDocument();
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: () => {
          throw new Error("sync");
        },
      },
      configurable: true,
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Copy chunk ID" })[0]);
    expect(screen.getByText("Copy failed")).toBeInTheDocument();
    expect(screen.queryByText("Copied")).toBeNull();
  });

  it("gives the copy button a hit area of at least 32px", () => {
    render(<Harness isAdmin />);
    fireEvent.click(screen.getByRole("button", { name: /Retrieval details/ }));
    expect(screen.getAllByRole("button", { name: "Copy chunk ID" })[0].className).toContain("before:-inset-2");
  });

  it("marks only the relied-on span and opens the document", () => {
    const onOpen = vi.fn();
    render(<Harness onOpen={onOpen} />);
    expect(within(passageRow(1)).getByText("sixteen weeks of fully paid leave", { exact: false }).tagName).toBe("MARK");
    fireEvent.click(within(passageRow(2)).getByRole("button", { name: /Open document/ }));
    expect(onOpen).toHaveBeenCalledWith(2);
  });

  it("renders a passage skeleton while loading and a close button", () => {
    const onClose = vi.fn();
    render(
      <CitationLinkProvider>
        <EvidencePanel
          cited={[]}
          isAdmin={false}
          loading
          onClose={onClose}
          onOpenDocument={() => {}}
          onOpenRetrieved={() => {}}
          retrieved={[]}
        />
      </CitationLinkProvider>,
    );
    expect(screen.getAllByText("Loading passage").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Close evidence" }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe("ReaderIndex", () => {
  it("shows admins how the document is indexed, collapsed, with its id to copy", () => {
    render(<ReaderIndex chunkCount={7} documentId="bw_hr_parental_leave_policy" generation="g-c305cf57" retrievalMode="Keyword search" />);
    const toggle = screen.getByRole("button", { name: /Index/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect([...document.querySelectorAll("dt")].map((dt) => dt.textContent)).toEqual(["Retrieval", "Generation", "Chunks", "Document ID"]);
    expect(screen.getByText("Chunks").nextElementSibling).toHaveTextContent("7");
    expect(screen.getByText("bw_hr_parental_leave_policy")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy document ID" })).toBeInTheDocument();
  });

  it("leaves the generation and the chunks out when they aren't known", () => {
    render(<ReaderIndex documentId="bw_x" retrievalMode="Hybrid search" />);
    fireEvent.click(screen.getByRole("button", { name: /Index/ }));
    expect([...document.querySelectorAll("dt")].map((dt) => dt.textContent)).toEqual(["Retrieval", "Document ID"]);
  });
});

const doc: ReaderDocumentView = {
  title: "Parental Leave Policy",
  version: "2.0",
  effective: "1 Feb 2026",
  reviewBy: "Not set",
  reviewOverdue: false,
  readableBy: { label: "Everyone", everyone: true },
  owner: "HR",
  fileName: "parental-leave-policy-2026-with-a-long-name.md",
  sections: [
    {
      heading: "Overview and Eligibility",
      text: "Brightwell offers paid leave. Eligible after six months.",
      marks: [{ start: 30, end: 56, citation: 2 }],
    },
    {
      heading: "Paid Leave Duration",
      text: "You get sixteen weeks of leave.",
      marks: [{ start: 8, end: 21, citation: 1 }],
    },
  ],
};

describe("DocumentReader", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is quiet beside the page: sections and the active span, no details", () => {
    Element.prototype.scrollIntoView = vi.fn();
    render(
      <CitationLinkProvider>
        <DocumentReader activeN={1} doc={doc} onBack={() => {}} onClose={() => {}} />
      </CitationLinkProvider>,
    );
    expect(screen.getByRole("complementary", { name: "Document" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Parental Leave Policy" })).toBeInTheDocument();
    expect(screen.queryByText("Version")).not.toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "About this document" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Paid Leave Duration" })).toBeInTheDocument();
    expect(screen.getByText("sixteen weeks").closest("mark")).toHaveAttribute("data-active", "true");
    expect(screen.getByText("Eligible after six months.").closest("mark")).not.toHaveAttribute("data-active");
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it("shows the details as a key-value list only when expanded, and Collapse brings it back", () => {
    const onExpanded = vi.fn();
    const { rerender } = render(
      <CitationLinkProvider>
        <DocumentReader activeN={null} doc={doc} onClose={() => {}} onExpandedChange={onExpanded} />
      </CitationLinkProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Expand" }));
    expect(onExpanded).toHaveBeenLastCalledWith(true);
    rerender(
      <CitationLinkProvider>
        <DocumentReader activeN={null} doc={doc} expanded onAsk={() => {}} onClose={() => {}} onExpandedChange={onExpanded} />
      </CitationLinkProvider>,
    );
    const about = screen.getByRole("complementary", { name: "About this document" });
    const terms = [...about.querySelectorAll("dt")].map((dt) => dt.textContent);
    expect(terms).toEqual(["Readable by", "Owner", "Version", "Effective", "Review by", "File"]);
    // The whole file name, wrapping rather than cut short.
    expect(within(about).getByText("parental-leave-policy-2026-with-a-long-name.md")).toHaveClass("ub-kv-wrap");
    expect(within(about).getByText("2.0")).toBeInTheDocument();
    expect(within(about).getByText("1 Feb 2026")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ask about this" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Collapse" }));
    expect(onExpanded).toHaveBeenLastCalledWith(false);
  });

  it("says the dates and an overdue review beside the page too, and tells a cited version's effective date from the live one's", () => {
    const overdue = { ...doc, effective: "1 May 2024 when answered", effectiveNow: "1 Feb 2026", reviewBy: "1 Aug 2026", reviewOverdue: true };
    const reader = (expanded: boolean) => (
      <CitationLinkProvider>
        <DocumentReader activeN={null} doc={overdue} expanded={expanded} onClose={() => {}} />
      </CitationLinkProvider>
    );
    const { rerender } = render(reader(false));
    expect(screen.getByText("Review overdue")).toBeInTheDocument();
    expect(screen.getByText("Effective: 1 May 2024 when answered, now 1 Feb 2026")).toBeInTheDocument();
    rerender(reader(true));
    expect(screen.queryByText(/^Effective: /)).toBeNull();
    // Told once: in the details column, not under the title too.
    expect(within(screen.getByRole("complementary", { name: "About this document" })).getByText("Review overdue")).toBeInTheDocument();
    expect(screen.getAllByText("Review overdue")).toHaveLength(1);
    const rows = [...document.querySelectorAll(".ub-kv dt")].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]);
    expect(rows).toContainEqual(["Effective", "1 May 2024 when answered"]);
    expect(rows).toContainEqual(["Effective now", "1 Feb 2026"]);
    expect(rows).toContainEqual(["Review by", "1 Aug 2026Review overdue"]);
  });

  it("offers no Expand where the panel can't expand (the sheet)", () => {
    render(
      <CitationLinkProvider>
        <DocumentReader activeN={null} doc={doc} onClose={() => {}} />
      </CitationLinkProvider>,
    );
    expect(screen.queryByRole("button", { name: "Expand" })).not.toBeInTheDocument();
  });

  it("wires back, copy link and close", async () => {
    const [onBack, onClose, onCopy] = [vi.fn(), vi.fn(), vi.fn()];
    render(
      <CitationLinkProvider>
        <DocumentReader activeN={1} doc={doc} onBack={onBack} onClose={onClose} onCopyLink={onCopy} />
      </CitationLinkProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Back to evidence" }));
    fireEvent.click(screen.getByRole("button", { name: "Close document" }));
    fireEvent.pointerDown(screen.getByRole("button", { name: "More" }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Copy link to passage" }));
    expect([onBack, onClose, onCopy].every((f) => f.mock.calls.length === 1)).toBe(true);
  });

  it("offers the original in More only when the document has one, also on a page with no link to copy", async () => {
    const { rerender } = render(<DocumentReader activeN={null} doc={doc} onClose={() => {}} />);
    expect(screen.queryByRole("button", { name: "More" })).not.toBeInTheDocument();
    rerender(<DocumentReader activeN={null} doc={{ ...doc, originalHref: "/api/documents/upl-1/original" }} onClose={() => {}} />);
    fireEvent.pointerDown(screen.getByRole("button", { name: "More" }), { button: 0, ctrlKey: false });
    const item = await screen.findByRole("menuitem", { name: "Download original" });
    expect(item).toHaveAttribute("href", "/api/documents/upl-1/original");
    expect(item).toHaveAttribute("download");
    expect(screen.getAllByRole("menuitem")).toHaveLength(1);
  });

  it("steps through the document's citations in reading order, wrapping at the ends", () => {
    Element.prototype.scrollIntoView = vi.fn();
    const onActive = vi.fn();
    render(
      <CitationLinkProvider>
        <DocumentReader activeN={2} doc={doc} onActiveChange={onActive} onClose={() => {}} />
      </CitationLinkProvider>,
    );
    const stepper = screen.getByRole("group", { name: "Citations" });
    expect(stepper.querySelector(":scope > span[aria-hidden='true']")).toHaveTextContent("2Overview and Eligibility1/2");
    // A polite live region says where the stepper is, so a step is announced.
    const live = stepper.querySelector("[aria-live='polite']");
    expect(live).toHaveTextContent("Citation 2, 1 of 2: Overview and Eligibility");
    fireEvent.click(within(stepper).getByRole("button", { name: "Next citation" }));
    expect(onActive).toHaveBeenLastCalledWith(1);
    fireEvent.click(within(stepper).getByRole("button", { name: "Previous citation" }));
    expect(onActive).toHaveBeenLastCalledWith(1);
    // The number in the margin moves the reader to its citation too.
    fireEvent.click(screen.getByRole("button", { name: "Citation 1" }));
    expect(onActive).toHaveBeenLastCalledWith(1);
  });

  it("brings the current citation's passage to the upper part of the view, and back there when it's picked again", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const at = (activeN: number, visit: number) => (
      <CitationLinkProvider>
        <DocumentReader activeN={activeN} doc={doc} onClose={() => {}} section="Paid Leave Duration" visit={visit} />
      </CitationLinkProvider>
    );
    const { rerender } = render(at(1, 0));
    const passage = screen.getByText("sixteen weeks").closest(".ub-reader-passage");
    expect(passage).not.toBeNull();
    expect(scroll.mock.contexts).toEqual([passage]);
    expect(scroll).toHaveBeenLastCalledWith(expect.objectContaining({ block: "start" }));
    // Nothing was picked: the reader stays where the person scrolled it.
    rerender(at(1, 0));
    expect(scroll).toHaveBeenCalledTimes(1);
    rerender(at(1, 1));
    expect(scroll.mock.contexts).toEqual([passage, passage]);
  });

  it("lands on the first span of a citation that has several", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const several: ReaderDocumentView = {
      ...doc,
      sections: [
        { heading: "Leave", text: "Eighteen weeks. Then a pause. Paid in full.", marks: [{ start: 30, end: 43, citation: 1 }, { start: 0, end: 15, citation: 1 }] },
        { heading: "Notice", text: "Eight weeks.", marks: [{ start: 0, end: 12, citation: 1 }] },
      ],
    };
    render(
      <CitationLinkProvider>
        <DocumentReader activeN={1} doc={several} onClose={() => {}} />
      </CitationLinkProvider>,
    );
    expect(screen.getAllByRole("button", { name: "Citation 1" })).toHaveLength(3);
    expect(scroll.mock.contexts).toEqual([screen.getByText("Eighteen weeks.").closest(".ub-reader-passage")]);
  });

  it("opens at the cited section again after another document was open", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const at = (loading: boolean) => (
      <CitationLinkProvider>
        <DocumentReader activeN={9} doc={doc} loading={loading} onClose={() => {}} section="Paid Leave Duration" />
      </CitationLinkProvider>
    );
    const { rerender } = render(at(false));
    expect(scroll).toHaveBeenCalledTimes(1);
    rerender(at(true));
    rerender(at(false));
    expect(scroll).toHaveBeenCalledTimes(2);
  });

  it("opens at the cited section when the citation has no span to go to", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const { container } = render(
      <CitationLinkProvider>
        <DocumentReader activeN={9} doc={doc} onClose={() => {}} section="Paid Leave Duration" />
      </CitationLinkProvider>,
    );
    expect(scroll.mock.contexts).toEqual([container.querySelector("[data-section='1']")]);
  });

  it("shows no current citation when opened without one: Next goes to the first, Previous to the last", () => {
    Element.prototype.scrollIntoView = vi.fn();
    const onActive = vi.fn();
    const { rerender } = render(
      <CitationLinkProvider>
        <DocumentReader activeN={null} doc={doc} onActiveChange={onActive} onClose={() => {}} />
      </CitationLinkProvider>,
    );
    const stepper = screen.getByRole("group", { name: "Citations" });
    expect(stepper.querySelector(":scope > span[aria-hidden='true']")).toHaveTextContent(/^2 citations$/);
    expect(stepper.querySelector("[data-active='true']")).toBeNull();
    fireEvent.click(within(stepper).getByRole("button", { name: "Next citation" }));
    expect(onActive).toHaveBeenLastCalledWith(2);
    fireEvent.click(within(stepper).getByRole("button", { name: "Previous citation" }));
    expect(onActive).toHaveBeenLastCalledWith(1);
    // Landing on a citation changes the live region's text, which is what a screen reader announces.
    rerender(
      <CitationLinkProvider>
        <DocumentReader activeN={1} doc={doc} onActiveChange={onActive} onClose={() => {}} />
      </CitationLinkProvider>,
    );
    expect(stepper.querySelector("[aria-live='polite']")).toHaveTextContent("Citation 1, 2 of 2: Paid Leave Duration");
    // One citation, not yet current: Next still goes to it.
    const one: ReaderDocumentView = { ...doc, sections: [doc.sections[1]] };
    rerender(
      <CitationLinkProvider>
        <DocumentReader activeN={null} doc={one} onActiveChange={onActive} onClose={() => {}} />
      </CitationLinkProvider>,
    );
    const next = within(screen.getByRole("group", { name: "Citations" })).getByRole("button", { name: "Next citation" });
    expect(next).toBeEnabled();
    fireEvent.click(next);
    expect(onActive).toHaveBeenLastCalledWith(1);
  });

  it("shows no stepper for a document opened without citations", () => {
    const plain: ReaderDocumentView = { ...doc, sections: doc.sections.map((section) => ({ ...section, marks: [] })) };
    render(
      <CitationLinkProvider>
        <DocumentReader activeN={null} doc={plain} onClose={() => {}} />
      </CitationLinkProvider>,
    );
    expect(screen.queryByRole("group", { name: "Citations" })).not.toBeInTheDocument();
  });

  it("opens the contents as a popover from the header's Contents button, with focus in the list, and jumps to a section", async () => {
    // Radix registers its outside-click listener, waits for the click and returns focus on timers and microtasks: a
    // fake clock runs the timers and act flushes the rest.
    vi.useFakeTimers();
    const tick = () => act(async () => vi.runOnlyPendingTimers());
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    render(
      <CitationLinkProvider>
        <DocumentReader activeN={null} doc={doc} onClose={() => {}} />
      </CitationLinkProvider>,
    );
    // One Contents button, in the header; no strip on the page's edge. Collapsed by default; a disclosure, not a toggle.
    const button = screen.getByRole("button", { name: "Contents" });
    expect(screen.getAllByRole("button", { name: "Contents" })).toHaveLength(1);
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button).not.toHaveAttribute("aria-pressed");
    expect(screen.queryByRole("dialog", { name: "Contents" })).not.toBeInTheDocument();

    // Enter on the focused button (a click): the list opens and focus lands on the section in view.
    button.focus();
    fireEvent.click(button);
    const list = screen.getByRole("dialog", { name: "Contents" });
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(button).toHaveAttribute("aria-controls", list.id);
    const items = within(list).getAllByRole("button");
    expect(items[0]).toHaveAttribute("aria-current", "location");
    expect(items[0]).toHaveFocus();
    // Tab stays in the list: past the last section it comes back to the first.
    items[items.length - 1].focus();
    fireEvent.keyDown(items[items.length - 1], { key: "Tab" });
    expect(items[0]).toHaveFocus();
    // Escape closes it and puts focus back on the button.
    fireEvent.keyDown(items[0], { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Contents" })).not.toBeInTheDocument();
    // Radix returns focus a tick after the list unmounts.
    await tick();
    expect(button).toHaveFocus();

    // A click outside closes it.
    fireEvent.click(button);
    screen.getByRole("dialog", { name: "Contents" });
    await tick();
    fireEvent.pointerDown(document.body);
    fireEvent.click(document.body);
    await tick();
    expect(screen.queryByRole("dialog", { name: "Contents" })).not.toBeInTheDocument();

    // Picking a section goes there, closes the list and puts focus back on the button; the list then marks it.
    fireEvent.click(button);
    const open = screen.getByRole("dialog", { name: "Contents" });
    fireEvent.click(within(open).getByRole("button", { name: /Paid Leave Duration/ }));
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ block: "start" }));
    expect(screen.queryByRole("dialog", { name: "Contents" })).not.toBeInTheDocument();
    await tick();
    expect(button).toHaveFocus();
    fireEvent.click(button);
    const again = screen.getByRole("dialog", { name: "Contents" });
    const picked = within(again).getByRole("button", { name: /Paid Leave Duration/ });
    expect(picked).toHaveAttribute("aria-current", "location");
    expect(picked).toHaveFocus();
  });

  it("opens at a section when it isn't on a citation", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const plain: ReaderDocumentView = { ...doc, sections: doc.sections.map((section) => ({ ...section, marks: [] })) };
    const { container } = render(
      <CitationLinkProvider>
        <DocumentReader activeN={null} doc={plain} onClose={() => {}} section="  paid leave   DURATION " />
      </CitationLinkProvider>,
    );
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll.mock.contexts[0]).toBe(container.querySelector("[data-section='1']"));
  });

  it("lists citations in reading order and finds sections by heading", () => {
    expect(readerCitations(doc).map((citation) => [citation.n, citation.heading])).toEqual([
      [2, "Overview and Eligibility"],
      [1, "Paid Leave Duration"],
    ]);
    expect(sectionIndex(doc, "overview and eligibility")).toBe(0);
    expect(sectionIndex(doc, "Missing")).toBe(-1);
  });

  it("draws a section's Markdown, with a span inside a table row highlighted and numbered", () => {
    Element.prototype.scrollIntoView = vi.fn();
    const text = ["Prices for 2027:", "", "| Plan | CAD |", "|---|---|", "| Relay Premium | 3,264 |", "| Relay Basic | 1,200 |"].join("\n");
    const start = text.indexOf("| Relay Premium");
    const table: ReaderDocumentView = {
      ...doc,
      sections: [{ heading: "Price List", text, marks: [{ start, end: text.indexOf("\n", start), citation: 1 }] }],
    };
    const { container } = render(
      <CitationLinkProvider>
        <DocumentReader activeN={1} doc={table} onClose={() => {}} />
      </CitationLinkProvider>,
    );
    const cells = [...container.querySelectorAll("td")];
    expect(cells.map((td) => td.textContent)).toEqual(["1Relay Premium", "3,264", "Relay Basic", "1,200"]);
    expect([...container.querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["Relay Premium", "3,264"]);
    expect(cells[0].querySelector("button")).toHaveAccessibleName("Citation 1");
    expect(container).not.toHaveTextContent("|");
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("shows bare rows read from a picture as a table, the stored span still on its row, and leaves typed documents as written", () => {
    Element.prototype.scrollIntoView = vi.fn();
    const text = ["Closures", "Date | Office", "2027-01-01 | Denver", "2027-01-18 | Dublin", "Closed days are paid."].join("\n");
    const start = text.indexOf("2027-01-18");
    const marks = [{ start, end: text.indexOf("\n", start), citation: 1 }];
    const read = (fileName: string) =>
      render(
        <CitationLinkProvider>
          <DocumentReader activeN={1} doc={{ ...doc, fileName, sections: [{ heading: "Closures", text, marks }] }} onClose={() => {}} />
        </CitationLinkProvider>,
      ).container;
    const picture = read("office-closures.png");
    expect([...picture.querySelectorAll("th")].map((cell) => cell.textContent)).toEqual(["Date", "Office"]);
    expect([...picture.querySelectorAll("mark")].map((mark) => mark.textContent)).toEqual(["2027-01-18", "Dublin"]);
    cleanup();
    expect(read("office-closures.md").querySelector("table")).toBeNull();
  });

  it("highlights a span that crosses bold text in every piece, with one number", () => {
    const text = "Leave is **18 weeks** at full pay. Other text.";
    const end = text.indexOf("Other") - 1;
    const bold: ReaderDocumentView = { ...doc, sections: [{ heading: "Leave", text, marks: [{ start: 0, end, citation: 2 }] }] };
    const { container } = render(
      <CitationLinkProvider>
        <DocumentReader activeN={null} doc={bold} onClose={() => {}} />
      </CitationLinkProvider>,
    );
    expect([...container.querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["Leave is ", "18 weeks", " at full pay."]);
    expect(container.querySelector("strong mark")).toHaveTextContent("18 weeks");
    expect(screen.getAllByRole("button", { name: "Citation 2" })).toHaveLength(1);
  });
});
