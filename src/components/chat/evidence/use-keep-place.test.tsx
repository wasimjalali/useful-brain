import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ReaderDocumentView } from "@/lib/contracts/chat-view";

import { CitationLinkProvider } from "./citation-link";
import { DocumentReader } from "./document-reader";

const VIEW_TOP = 100;
const VIEW_HEIGHT = 800;

/** Ten sections, with a citation in one of them. */
const docCiting = (part: number): ReaderDocumentView => ({
  title: "Onboarding Guide",
  fileName: "onboarding.md",
  readableBy: { label: "Everyone", everyone: true },
  owner: "HR",
  version: "3",
  effective: "Jan 2026",
  reviewBy: "Not set",
  reviewOverdue: false,
  sections: Array.from({ length: 10 }, (_, index) => ({
    heading: `Part ${index}`,
    text: `Words of part ${index}.`,
    marks: index === part ? [{ start: 0, end: 5, citation: 1 }] : [],
  })),
});

/** A layout jsdom doesn't have: each section is as tall as the width makes it, half as wide twice as tall. */
let width: number;
let scrolled: number;
let resized: () => void;
const height = () => 400_000 / width;
const scroller = () => document.querySelector<HTMLElement>("[data-slot='scroll-area-viewport']")!;

beforeEach(() => {
  width = 400;
  scrolled = 0;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly callback: () => void) {}
      observe(element: Element) {
        if (element === document.querySelector("[data-slot='scroll-area-viewport']")) resized = this.callback;
      }
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(() => width);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(() => VIEW_HEIGHT);
  // Like a browser, never past the end.
  vi.spyOn(Element.prototype, "scrollTop", "get").mockImplementation(() => (scrolled = Math.min(scrolled, 10 * height() - VIEW_HEIGHT)));
  vi.spyOn(Element.prototype, "scrollTop", "set").mockImplementation((to) => void (scrolled = Math.max(0, to)));
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const box = (top: number, tall: number) => new DOMRect(0, top, width, tall);
    if (this.matches("[data-slot='scroll-area-viewport']")) return box(VIEW_TOP, VIEW_HEIGHT);
    const section = this.closest<HTMLElement>("[data-section]");
    if (!section) return box(VIEW_TOP - scroller().scrollTop, 0);
    return box(VIEW_TOP + Number(section.dataset.section) * height() - scroller().scrollTop, height());
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function open(activeN: number | null, part = 6) {
  render(
    <CitationLinkProvider>
      <DocumentReader activeN={activeN} doc={docCiting(part)} onClose={() => {}} />
    </CitationLinkProvider>,
  );
}
function scrollTo(top: number) {
  scroller().scrollTop = top;
  fireEvent.scroll(scroller());
}
function resize(to: number) {
  width = to;
  act(() => resized());
  fireEvent.scroll(scroller());
}
const topOf = (element: Element) => element.getBoundingClientRect().top - VIEW_TOP;

describe("the reader's place when its width changes", () => {
  it("keeps the cited passage where it was, wider and back", () => {
    open(1);
    const passage = document.querySelector("[data-landing]")!;
    scrollTo(5_800);
    expect(topOf(passage)).toBe(200);
    resize(800);
    expect(topOf(passage)).toBe(200);
    resize(400);
    expect(topOf(passage)).toBe(200);
  });

  it("keeps the text being read once the passage is scrolled away, or without one", () => {
    open(1);
    // Halfway through part 2.
    scrollTo(2_500);
    resize(800);
    expect(scroller().scrollTop).toBe(1_250);
    expect(topOf(screen.getByText("Words of part 2."))).toBe(-250);
  });

  it("puts the passage back after a width where the document's end was in the way", () => {
    open(1, 9);
    const passage = document.querySelector("[data-landing]")!;
    scrollTo(8_800);
    expect(topOf(passage)).toBe(200);
    resize(800);
    expect(topOf(passage)).toBe(300);
    resize(400);
    expect(topOf(passage)).toBe(200);
  });

  it("stays at the start with a passage on the first screen, unless the passage would leave it", () => {
    width = 800;
    open(1, 1);
    const passage = document.querySelector("[data-landing]")!;
    expect(topOf(passage)).toBe(500);
    resize(640);
    expect(scroller().scrollTop).toBe(0);
    resize(400);
    expect(topOf(passage)).toBe(500);
    resize(800);
    expect(scroller().scrollTop).toBe(0);
  });

  it("keeps its place through a scroll the new width caused, and leaves the start of a document alone", () => {
    open(null);
    resize(800);
    expect(scroller().scrollTop).toBe(0);
    scrollTo(2_000);
    width = 1_600;
    // The text got shorter, so the browser cut the scroll before anyone was told.
    expect(scroller().scrollTop).toBe(1_700);
    fireEvent.scroll(scroller());
    act(() => resized());
    expect(scroller().scrollTop).toBe(1_000);
  });
});
