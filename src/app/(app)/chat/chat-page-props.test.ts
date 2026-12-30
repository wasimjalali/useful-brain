import { expect, it, vi } from "vitest";

const { env } = vi.hoisted(() => ({ env: {} as { DEMO_MODE?: string } }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: async () => ({ env }) }));

import { dictationOffered } from "./chat-page-props";

it("offers dictation everywhere but on the public demo", async () => {
  expect(await dictationOffered()).toBe(true);
  env.DEMO_MODE = "true";
  expect(await dictationOffered()).toBe(false);
});
