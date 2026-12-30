// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// The speech model sits beside company documents in one bucket. It can't be taken for one, cleaned up or indexed while
// every stored file is reached only by a key D1 holds, so the first code to list the bucket has to deal with it.
it("nothing lists the documents' bucket", () => {
  const files = ["workers/brain/src", "workers/ingestion/src", "src/lib"].flatMap((folder) =>
    readdirSync(folder, { recursive: true, encoding: "utf8" })
      .filter((name) => /\.tsx?$/.test(name) && !/\.test\./.test(name))
      .map((name) => join(folder, name)),
  );
  expect(files).toContain("workers/brain/src/draft-files.ts");
  const lists = /\b(SOURCES|sources|bucket)\??\.list\(/;
  expect("await env.SOURCES.list({ prefix })").toMatch(lists);
  expect(files.filter((file) => lists.test(readFileSync(file, "utf8")))).toEqual([]);
});
