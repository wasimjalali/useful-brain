// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

import { assetSizes, MAX_ASSET_BYTES, tooLarge } from "./check-asset-size.mjs";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "assets-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("names a file over 25 MiB in any folder, and lets one of exactly 25 MiB through", () => {
  mkdirSync(join(dir, "dictation/1.0"), { recursive: true });
  // Sparse, so nothing this large is written.
  for (const [name, bytes] of [["fits.wasm", MAX_ASSET_BYTES], ["dictation/1.0/webgpu.wasm", MAX_ASSET_BYTES + 1]] as const) {
    writeFileSync(join(dir, name), "");
    truncateSync(join(dir, name), bytes);
  }
  expect(tooLarge(assetSizes([dir])).map(({ path }) => path)).toEqual([join(dir, "dictation/1.0/webgpu.wasm")]);
  expect(() => assetSizes([join(dir, "gone")])).toThrow("ENOENT");
});
