// @vitest-environment node
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { firstLoadFiles, report } from "./check-first-load.mjs";

let dir: string;

function write(path: string, content: string | Buffer) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
}

/** A build the way Next 16 writes one: a root chunk, a layout chunk, a page chunk and one preloaded font. */
function build(entryJSFiles: Record<string, string[]>) {
  write("build-manifest.json", JSON.stringify({ rootMainFiles: ["static/chunks/root.js"] }));
  write(
    "server/app/(app)/chat/page_client-reference-manifest.js",
    `globalThis.__RSC_MANIFEST = globalThis.__RSC_MANIFEST || {};\nglobalThis.__RSC_MANIFEST["/(app)/chat/page"] = ${JSON.stringify({ entryJSFiles })}`,
  );
  write("server/app/(app)/chat/page/next-font-manifest.json", JSON.stringify({ app: { "src/app/(app)/chat/page": ["static/media/brand.woff2"] } }));
  // Random hex, so gzip can't shrink a chunk to nothing.
  for (const name of ["root", "layout", "page"]) write(`static/chunks/${name}.js`, randomBytes(1000).toString("hex"));
  write("static/media/brand.woff2", randomBytes(3000));
}

const chat = { name: "New chat", route: "(app)/chat" };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "first-load-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("the first-load size check", () => {
  it("counts the root, layout and page scripts once each, and fails only the measure that is over", () => {
    build({ "src/app/layout": ["static/chunks/layout.js"], "src/app/(app)/chat/page": ["static/chunks/layout.js", "static/chunks/page.js"] });
    expect(firstLoadFiles(dir, chat.route).scripts).toEqual(["static/chunks/root.js", "static/chunks/layout.js", "static/chunks/page.js"]);
    // Three chunks of 2,000 hex characters gzip to a little over 1,000 bytes each.
    expect(report(dir, [{ ...chat, scripts: 4_500, fonts: 3_000 }]).over).toBe(false);
    const tight = report(dir, [{ ...chat, scripts: 3_000, fonts: 3_000 }]);
    expect(tight.over).toBe(true);
    expect(tight.lines.map((line) => line.slice(0, 5))).toEqual(["OVER ", "ok   "]);
    expect(report(dir, [{ ...chat, scripts: 4_500, fonts: 2_999 }]).over).toBe(true);
  });

  it("fails loud when Next's manifests no longer name any script", () => {
    build({});
    expect(() => report(dir, [{ ...chat, scripts: 1, fonts: 1 }])).toThrow("changed shape");
  });
});
