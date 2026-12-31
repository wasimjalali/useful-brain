import { getURLFromRedirectError } from "next/dist/client/components/redirect";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { expect, it, vi } from "vitest";

const platform = vi.hoisted(() => ({ env: {} as Record<string, string>, session: undefined as string | undefined }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: async () => ({ env: platform.env }) }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => (platform.session ? { value: platform.session } : undefined) }),
}));
vi.mock("next/navigation", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/navigation")>()) }));
vi.mock("@/app/shell-data", () => ({ loadHomeDestination: async () => "/admin/sources" }));

import Home from "./page";

it.each([
  ["sign-in without a session", "session", undefined, "/login"],
  ["the person's own start page with one", "session", "token", "/admin/sources"],
  ["the workspace on this computer, which has no sign-in", "loopback", undefined, "/admin/sources"],
])("sends / to %s, and never to our marketing page", async (_case, IDENTITY_MODE, session, target) => {
  platform.env = { IDENTITY_MODE };
  platform.session = session;
  const error = await Home().catch((thrown: unknown) => thrown);
  if (!isRedirectError(error)) throw new Error(`Expected a redirect, got ${String(error)}`);
  expect(getURLFromRedirectError(error)).toBe(target);
});
