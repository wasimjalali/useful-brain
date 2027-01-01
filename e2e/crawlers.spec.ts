// What a search engine reads on the demo, on the real stack: a static file would answer before the Worker, which no unit
// test can see. Nothing here writes.
import { expect, test } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } });

test("crawlers may read the demo, and the sitemap lists its public page alone", async ({ request }) => {
  const robots = await request.get("/robots.txt");
  expect(robots.status()).toBe(200);
  expect((await robots.text()).split("\n")).toEqual(["User-agent: *", "Disallow: /api/", "Allow: /", "", expect.stringMatching(/^Sitemap: http.+\/sitemap\.xml$/), ""]);
  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap.match(/<loc>[^<]*<\/loc>/g)).toEqual([expect.stringMatching(/\/open<\/loc>$/)]);
  // The one page to find is the one page without the mark.
  expect((await request.get("/open")).headers()["x-robots-tag"]).toBeUndefined();
  expect((await request.get("/login")).headers()["x-robots-tag"]).toBe("noindex");
});
