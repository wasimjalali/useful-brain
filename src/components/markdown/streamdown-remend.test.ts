import * as real from "remend";
import { expect, it, vi } from "vitest";

import nextConfig from "../../../next.config";

import { warmLateParts } from "@/components/chat/late-parts";

import remend, { INCOMPLETE_IMAGE_PLACEHOLDER } from "./streamdown-remend";

it("stands in for remend in the build, and finishes Markdown once the late parts are in", async () => {
  vi.spyOn(console, "warn");
  expect(nextConfig.turbopack?.resolveAlias?.remend).toBe("./src/components/markdown/streamdown-remend.ts");
  expect(INCOMPLETE_IMAGE_PLACEHOLDER).toBe(real.INCOMPLETE_IMAGE_PLACEHOLDER);
  expect(remend("**Note")).toBe("**Note");
  await warmLateParts();
  expect(console.warn).not.toHaveBeenCalled();
  expect(remend("**Note")).toBe("**Note**");
});
