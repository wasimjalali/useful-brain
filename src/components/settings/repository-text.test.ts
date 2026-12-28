import { expect, it } from "vitest";

import { onlyRepository, readRepositoryText } from "./repository-text";

const handbook = { repository: "brightwell-synthetic/handbook" };

it.each([
  [" brightwell-synthetic/handbook ", handbook],
  ["https://github.com/brightwell-synthetic/handbook", handbook],
  ["github.com/brightwell-synthetic/handbook.git", handbook],
  ["https://github.com/brightwell-synthetic/handbook/issues?q=is%3Aopen", handbook],
  ["https://github.com/brightwell-synthetic/handbook/tree/main", { ...handbook, branch: "main", pathPrefix: "" }],
  ["https://github.com/brightwell-synthetic/handbook/tree/main/docs/how%20to", { ...handbook, branch: "main", pathPrefix: "docs/how to" }],
  ["https://github.com/brightwell-synthetic/handbook/tree/%E0%A4%A", handbook],
  ["handbook", null],
  ["https://github.com/brightwell-synthetic", null],
  ["https://gitlab.com/brightwell-synthetic/handbook", null],
  ["https://github.com.evil.example/brightwell-synthetic/handbook", null],
  ["", null],
])("reads %s", (text, expected) => {
  expect(readRepositoryText(text)).toEqual(expected);
});

it("starts on the only repository, or the only private one, since any token reads public ones", () => {
  const own = { ...handbook, defaultBranch: "main", private: true };
  const open = { repository: "brightwell-synthetic/docs", defaultBranch: "main", private: false };
  expect(onlyRepository([open])).toBe(open);
  expect(onlyRepository([open, own])).toBe(own);
  expect(onlyRepository([own, { ...own, repository: "brightwell-synthetic/wiki" }])).toBeNull();
  expect(onlyRepository([])).toBeNull();
});
