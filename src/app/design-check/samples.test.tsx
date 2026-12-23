import { renderToString } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => "/design-check",
  useSearchParams: () => new URLSearchParams(),
}));

import { DraftCheckSamples, ToFixSamples } from "./insights-samples";

// The build renders this page on the server, so a sample that can't render there breaks the build, not just the page.
it("renders the To fix and draft check samples on the server", () => {
  expect(renderToString(<ToFixSamples />)).toContain("Not a conflict");
  expect(renderToString(<DraftCheckSamples />)).toContain("Compare");
});
