import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import OpenPage, { dynamic, generateMetadata } from "./page";

const request = vi.hoisted(() => ({ headers: new Headers(), env: { DEMO_MODE: "true" } as { DEMO_MODE?: string } }));
vi.mock("next/navigation", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/navigation")>()) }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: async () => ({ env: request.env }) }));
vi.mock("next/headers", () => ({ headers: async () => request.headers }));

describe("the preview a shared /open link shows", () => {
  it("has the page's title, description and image, on the address the visitor asked for", async () => {
    request.headers = new Headers({ host: "app.example" });
    const { title, description, openGraph, twitter } = await generateMetadata();
    const images = [expect.objectContaining({ url: "https://app.example/open/share.png", width: 1200, height: 630 })];
    expect(openGraph).toMatchObject({ title, description, images });
    expect(twitter).toMatchObject({ card: "summary_large_image", title, description, images });
  });

  it("leaves the image out without an address, never guessing one", async () => {
    request.headers = new Headers();
    const { openGraph, twitter } = await generateMetadata();
    expect(openGraph).toMatchObject({ images: [] });
    expect(twitter).toMatchObject({ card: "summary", images: [] });
  });

  it("has an image of the size it says", () => {
    const png = readFileSync("public/open/share.png");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  });
});

it("is never rendered by the build, which can't know whether this is the demo", () => {
  expect(dynamic).toBe("force-dynamic");
});

it.each([{}, { DEMO_MODE: "false" }])("is a 404 anywhere but the demo (%o)", async (env) => {
  request.env = env;
  await expect(OpenPage()).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
  await expect(generateMetadata()).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
});
