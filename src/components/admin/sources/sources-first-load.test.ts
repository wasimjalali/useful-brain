// @vitest-environment jsdom
import { expect, it, vi } from "vitest";

const loaded = vi.hoisted(() => ({ markdown: false }));
vi.mock("@/components/markdown/markdown", () => {
  loaded.markdown = true;
  return { Markdown: () => null };
});

it("leaves the Markdown renderer out of what Sources loads up front", async () => {
  await import("./sources-page-client");
  expect(loaded.markdown).toBe(false);
  // The import compiles the page's whole tree, which takes more than the default 5s on a busy machine.
}, 30_000);
