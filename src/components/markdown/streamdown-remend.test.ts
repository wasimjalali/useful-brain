import * as real from "remend";
import { beforeAll, expect, it, vi } from "vitest";

import nextConfig from "../../../next.config";

import { warmLateParts } from "@/components/chat/late-parts";

import remend, { INCOMPLETE_IMAGE_PLACEHOLDER } from "./streamdown-remend";

let early: string;
beforeAll(async () => {
  vi.spyOn(console, "warn");
  early = remend("**Note");
  await warmLateParts();
});

it("stands in for remend in the build, and finishes Markdown once the late parts are in", () => {
  expect(nextConfig.turbopack?.resolveAlias?.remend).toBe("./src/components/markdown/streamdown-remend.ts");
  expect(INCOMPLETE_IMAGE_PLACEHOLDER).toBe(real.INCOMPLETE_IMAGE_PLACEHOLDER);
  expect(early).toBe("**Note");
  expect(console.warn).not.toHaveBeenCalled();
  expect(remend("**Note")).toBe("**Note**");
});
