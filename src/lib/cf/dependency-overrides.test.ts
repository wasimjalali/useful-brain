/** @vitest-environment node */

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const workspace = process.cwd();

describe("patched production-tree overrides", () => {
  it("pins postcss, nanoid, undici, ws and zod to patched versions", () => {
    const pkg = JSON.parse(readFileSync(path.join(workspace, "package.json"), "utf8")) as {
      overrides: Record<string, string>;
    };
    expect(pkg.overrides).toEqual({
      postcss: "8.5.26",
      nanoid: "3.3.18",
      undici: "7.30.2",
      ws: "8.23.4",
      zod: "4.6.7",
    });
    expect(JSON.parse(readFileSync(path.join(workspace, "node_modules/postcss/package.json"), "utf8")).version).toBe(
      "8.5.26",
    );
    expect(JSON.parse(readFileSync(path.join(workspace, "node_modules/nanoid/package.json"), "utf8")).version).toBe(
      "3.3.18",
    );
    for (const [name, version] of Object.entries({ undici: "7.30.2", ws: "8.23.4", zod: "4.6.7" })) {
      expect(JSON.parse(readFileSync(path.join(workspace, `node_modules/${name}/package.json`), "utf8")).version).toBe(
        version,
      );
    }
  });
});
