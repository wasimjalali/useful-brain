import "@testing-library/jest-dom/vitest";
import { vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    refresh: vi.fn(),
    replace: vi.fn(),
  }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));

// Node 26 has its own `localStorage` global (undefined without --localstorage-file) and `sessionStorage`, and Vitest
// keeps a Node global over jsdom's. Point both back at jsdom's, whose `Storage` the tests see.
const { jsdom } = globalThis as { jsdom?: { window: Window } };
if (jsdom) {
  for (const name of ["localStorage", "sessionStorage"] as const) {
    Object.defineProperty(globalThis, name, { configurable: true, get: () => jsdom.window[name] });
  }
}

// jsdom lacks APIs Radix calls: pointer capture and scrolling (select) and ResizeObserver (the popper behind tooltips
// and selects). Node-environment test files have no DOM to patch.
if (typeof Element !== "undefined") {
  if (!Element.prototype.hasPointerCapture) {
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.releasePointerCapture = () => {};
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
}
