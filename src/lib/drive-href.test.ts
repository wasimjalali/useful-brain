import { expect, it } from "vitest";

import { driveHref } from "./drive-href";

it.each([
  ["https://docs.google.com/document/d/leave/edit", true],
  ["https://drive.google.com/file/d/leave/view?usp=sharing", true],
  ["http://drive.google.com/file/d/leave", false],
  ["javascript:alert(1)//docs.google.com", false],
  ["https://docs.google.com.example.com/document", false],
  ["https://docs.google.com@example.com/document", false],
  ["https://user@docs.google.com/document", false],
  ["https://docs.google.com:8443/document", false],
  ["https://sites.google.com/view/leave", false],
  ["not a link", false],
  ["", false],
  [undefined, false],
])("links %s only when it's https on Google Drive or Docs", (url, allowed) => {
  expect(driveHref(url)).toBe(allowed ? url : null);
});
