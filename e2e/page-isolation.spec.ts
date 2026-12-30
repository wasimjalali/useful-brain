// Dictation's speech model uses threads only on an isolated page (src/proxy.ts, decision 0025), and only a real browser
// against the real stack shows that the header arrives and works. The demo itself has no dictation. Nothing here writes.
import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

import { VISITOR } from "./support";

test.use({ storageState: VISITOR });

const isolated = () => crossOriginIsolated && typeof SharedArrayBuffer === "function";

test("the app's pages are isolated, also after moving between them, and the public page isn't", async ({ page }) => {
  await page.goto("/library");
  expect(await page.evaluate(isolated)).toBe(true);
  await page.getByRole("link", { name: "New chat" }).first().click();
  await expect(page.getByRole("textbox", { name: "Question" })).toBeVisible();
  expect(await page.evaluate(isolated)).toBe(true);
  await page.goto("/open");
  expect(await page.evaluate(isolated)).toBe(false);
  // Read, not visited: the demo turns a visit to sign-in into a new visitor.
  expect((await page.request.get("/login")).headers()).not.toHaveProperty("document-isolation-policy");
});

test("the runtime's files are our own and kept for good, and the demo serves no model", async ({ request }) => {
  const { dependencies } = JSON.parse(readFileSync("package.json", "utf8")) as { dependencies: Record<string, string> };
  const folder = `/dictation/${dependencies["onnxruntime-web"]}`;
  for (const [file, type] of [["ort-wasm-simd-threaded.mjs", "javascript"], ["ort-wasm-simd-threaded.wasm", "application/wasm"]]) {
    const response = await request.get(`${folder}/${file}`);
    expect(response.status(), file).toBe(200);
    expect(response.headers()["content-type"], file).toContain(type);
    expect(response.headers()["cache-control"], file).toContain("immutable");
  }
  expect((await request.get("/api/dictation/model/tokenizer.json")).status()).toBe(404);
});
