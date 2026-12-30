// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// The speech model sits beside company documents in one bucket. It can't be taken for one, cleaned up or indexed while
// every stored file is reached only by a key D1 holds. None of this code calls a `list()` today, on anything, so the
// first one is worth a look: if it lists the bucket, it has to leave `dictation-model/` alone.
it("no Worker code lists the documents' bucket, whatever the variable is called", () => {
  const files = ["workers/brain/src", "workers/ingestion/src", "src/lib"].flatMap((folder) =>
    readdirSync(folder, { recursive: true, encoding: "utf8" })
      .filter((name) => /\.tsx?$/.test(name) && !/\.test\./.test(name))
      .map((name) => join(folder, name)),
  );
  expect(files).toContain("workers/brain/src/draft-files.ts");
  const lists = /\.list\s*(\?\.)?\s*[(<]/;
  for (const call of ["env.SOURCES.list({ prefix })", "store?.list?.()", "files\n  .list<Key>()"]) expect(call).toMatch(lists);
  expect(files.filter((file) => lists.test(readFileSync(file, "utf8")))).toEqual([]);
});
