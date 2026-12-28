import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import { generateMetadata } from "./page";

const request = vi.hoisted(() => ({ headers: new Headers() }));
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
