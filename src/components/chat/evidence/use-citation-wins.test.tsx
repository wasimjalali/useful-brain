import { fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ReaderDocumentView } from "@/lib/contracts/chat-view";

import { CitationLinkProvider } from "./citation-link";
import { DocumentReader } from "./document-reader";

const doc: ReaderDocumentView = {
  title: "Support SLA Policy",
  fileName: "sla.md",
  readableBy: { label: "Everyone", everyone: true },
  owner: "Support",
  version: "3",
  effective: "Jan 2026",
  reviewBy: "Not set",
  reviewOverdue: false,
  sections: [
    { heading: "Overview", text: "Words above.", marks: [] },
    { heading: "Targets", text: "A first response in 2 hours.", marks: [{ start: 0, end: 27, citation: 1 }] },
    { heading: "Contacts", text: "Words below.", marks: [] },
  ],
};

/** Where each place puts the scroller. */
const TOP = { "[data-landing]": 900, "[data-section='2']": 1_400 };

/**
 * The browser's part, which jsdom lacks: `home` is a keyboard scroll running on its own thread. A script's scroll moves
 * the view, but the running one still finishes last, at the top, and then says so.
 */
let top: number;
const scroller = () => document.querySelector<HTMLElement>("[data-slot='scroll-area-viewport']")!;
const homeStarts = () => fireEvent.scroll(scroller());
function homeEnds() {
  top = 0;
  fireEvent(scroller(), new Event("scrollend"));
}

beforeEach(() => {
  top = 0;
  vi.spyOn(Element.prototype, "scrollTop", "get").mockImplementation(() => top);
  Element.prototype.scrollIntoView = function (this: Element) {
    top = Object.entries(TOP).find(([place]) => this.matches(place))?.[1] ?? 0;
  };
});
afterEach(() => {
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const reader = (visit: number, at: { activeN: number | null; section?: string } = { activeN: 1 }) => (
  <CitationLinkProvider>
    <DocumentReader {...at} doc={doc} onClose={() => {}} visit={visit} />
  </CitationLinkProvider>
);

describe("a citation picked while the reader is scrolling", () => {
  it("ends at the passage, though the scroll already running finishes last", () => {
    const { rerender } = render(reader(0));
    homeStarts();
    rerender(reader(1));
    homeEnds();
    expect(top).toBe(900);
  });

  it("ends at the passage when its own scroll ends first and the older one then moves the view on", () => {
    vi.useFakeTimers();
    const { rerender } = render(reader(0));
    homeStarts();
    rerender(reader(1));
    fireEvent(scroller(), new Event("scrollend"));
    vi.advanceTimersByTime(500);
    // What Home had left to go, as in #536.
    top -= 233;
    fireEvent.scroll(scroller());
    fireEvent(scroller(), new Event("scrollend"));
    expect(top).toBe(900);
  });

  it("lets go a second after a scroll ends with the passage in place, so a screen reader's later one stands", () => {
    vi.useFakeTimers();
    const { rerender } = render(reader(0));
    homeStarts();
    rerender(reader(1));
    fireEvent(scroller(), new Event("scrollend"));
    vi.advanceTimersByTime(1_000);
    top = 300;
    fireEvent(scroller(), new Event("scrollend"));
    expect(top).toBe(300);
  });

  it("does the same for a citation that opens at its section", () => {
    const { rerender } = render(reader(0));
    homeStarts();
    rerender(reader(1, { activeN: null, section: "Contacts" }));
    homeEnds();
    expect(top).toBe(1_400);
  });

  it("lets go once the person scrolls", () => {
    const { rerender } = render(reader(0));
    homeStarts();
    rerender(reader(1));
    fireEvent.wheel(scroller());
    homeEnds();
    expect(top).toBe(0);
  });

  it("leaves later scrolls alone when nothing was running", () => {
    const { rerender } = render(reader(0));
    rerender(reader(1));
    homeStarts();
    homeEnds();
    expect(top).toBe(0);
  });
});
