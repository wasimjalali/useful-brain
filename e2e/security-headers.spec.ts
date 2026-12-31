// The security headers on the real stack: a page and a route come from the Worker (worker.js), a file from the asset
// server (public/_headers). Nothing here writes.
import { expect, test } from "@playwright/test";

import { VISITOR } from "./support";

test.use({ storageState: VISITOR });

test("no page can be framed and nothing is read as another type", async ({ request }) => {
  for (const path of ["/open", "/library", "/api/health", "/no-such-page"]) {
    const headers = (await request.get(path)).headers();
    expect(headers["x-content-type-options"], path).toBe("nosniff");
    expect(headers["content-security-policy"], path).toBe("frame-ancestors 'none'");
  }
  const file = await request.get("/brand/useful-brain-mark.svg");
  expect(file.headers()["content-type"]).toContain("image/svg+xml");
  expect(file.headers()["x-content-type-options"]).toBe("nosniff");
});
