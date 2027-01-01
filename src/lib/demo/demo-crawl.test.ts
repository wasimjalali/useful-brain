import { existsSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { crawlResponse, demoRobotsTag } from "./demo-crawl";

const demo = { DEMO_MODE: "true" };
const app = { DEMO_MODE: "false" };

describe("demo crawl rules", () => {
  it("lets crawlers into the demo, keeps them off the API and points at the sitemap", async () => {
    const response = crawlResponse(new Request("https://brain.usefulbuild.com/robots.txt"), demo);
    expect(response?.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    const body = await response!.text();
    expect(body).toContain("Disallow: /api/");
    expect(body).toContain("Allow: /");
    expect(body).not.toMatch(/^Disallow: \/$/m);
    expect(body).toContain("Sitemap: https://brain.usefulbuild.com/sitemap.xml");
  });

  it("lists only the landing page in the demo sitemap", async () => {
    const response = crawlResponse(new Request("https://brain.usefulbuild.com/sitemap.xml"), demo);
    const body = await response!.text();
    expect(body.match(/<loc>/g)).toHaveLength(1);
    expect(body).toContain("<loc>https://brain.usefulbuild.com/open</loc>");
  });

  it.each([{ DEMO_MODE: "false" }, {}, { DEMO_MODE: "TRUE" }])("blocks every crawler on any other app, and has no sitemap there: %j", async (env) => {
    const robots = crawlResponse(new Request("https://brain.brightwell.example/robots.txt"), env);
    expect(robots?.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await robots!.text()).toBe("User-agent: *\nDisallow: /\n");
    expect(crawlResponse(new Request("https://brain.brightwell.example/sitemap.xml"), env)).toBeNull();
  });

  it("has no static file to answer first: Workers serves those before the Worker runs, on every host", () => {
    for (const name of ["robots.txt", "sitemap.xml"]) expect(existsSync(`public/${name}`), name).toBe(false);
  });

  it("answers nothing but robots.txt and the sitemap", () => {
    expect(crawlResponse(new Request("https://brain.usefulbuild.com/chat"), demo)).toBeNull();
    expect(
      crawlResponse(new Request("https://brain.usefulbuild.com/robots.txt", { method: "POST" }), demo),
    ).toBeNull();
  });

  it("marks every demo page noindex except /open", () => {
    expect(demoRobotsTag("/open", demo)).toBeNull();
    expect(demoRobotsTag("/open/", demo)).toBeNull();
    for (const path of ["/", "/chat", "/login", "/admin/people", "/open-source", "/open/chat.png"]) {
      expect(demoRobotsTag(path, demo)).toBe("noindex");
    }
  });

  it("adds no header outside the demo", () => {
    expect(demoRobotsTag("/chat", app)).toBeNull();
    expect(demoRobotsTag("/chat", {})).toBeNull();
  });
});
