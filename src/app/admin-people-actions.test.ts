import { beforeEach, describe, expect, it, vi } from "vitest";

const brainFetch = vi.fn();

vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: async () => ({ env: { BRAIN: { fetch: brainFetch } } }),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

import { createInviteAction, createResetLinkAction, removePersonAction, renewInviteAction, setRoleAction } from "./admin-people-actions";

const brainReplies = (body: unknown, status: number) =>
  brainFetch.mockResolvedValue(
    typeof body === "string" ? new Response(body, { status }) : Response.json(body, { status }),
  );

beforeEach(() => {
  brainFetch.mockReset();
});

describe("People change actions keep the copy people see", () => {
  it("passes on a 409 refusal's message and known reason", async () => {
    brainReplies({ code: "CONFLICT", message: "You can't remove the last admin.", reason: "last_admin" }, 409);
    expect(await removePersonAction("p_1")).toEqual({
      ok: false,
      error: { code: "CONFLICT", message: "You can't remove the last admin.", reason: "last_admin" },
    });
  });

  it("drops a refusal reason outside the closed set", async () => {
    brainReplies({ code: "CONFLICT", message: "Something changed.", reason: "made_up" }, 409);
    expect(await removePersonAction("p_1")).toEqual({
      ok: false,
      error: { code: "CONFLICT", message: "Something changed.", reason: undefined },
    });
  });

  it("passes on Brain's message for a code the person can act on", async () => {
    brainReplies({ code: "FORBIDDEN", message: "You do not have permission to perform this action." }, 403);
    expect(await setRoleAction("p_1", "admin")).toEqual({
      ok: false,
      error: { code: "FORBIDDEN", message: "You do not have permission to perform this action." },
    });
  });

  it.each([
    ["an internal error", { code: "INTERNAL_ERROR", message: "The request could not be completed." }, 500],
    ["Brain unavailable", { code: "UNAVAILABLE", message: "Identity verification is temporarily unavailable." }, 503],
    ["a body that isn't JSON", "<html>Bad gateway</html>", 502],
  ] as const)("says the action's own failure for %s, never Brain's text", async (_case, body, status) => {
    brainReplies(body, status);
    const result = await setRoleAction("p_1", "member");
    expect(result).toMatchObject({ ok: false, error: { message: "Couldn't change the role." } });
  });

  it("reports a change Brain made", async () => {
    brainReplies({ changed: true }, 200);
    expect(await setRoleAction("p_1", "admin")).toEqual({ ok: true, changed: true });
  });
});

describe("createInviteAction", () => {
  it("returns the invite Brain created", async () => {
    brainReplies({ url: "https://example.com/invite/abc", expiresAt: 1 }, 200);
    expect(await createInviteAction({ email: "a@example.com", role: "member", department: "support" })).toEqual({
      ok: true,
      data: { url: "https://example.com/invite/abc", expiresAt: 1 },
    });
  });

  it("says why an invite was refused, with a known reason only", async () => {
    brainReplies({ code: "VALIDATION_FAILED", message: "raw", reason: "account_exists" }, 400);
    expect(await createInviteAction({ email: "a@example.com", role: "member", department: "support" })).toEqual({
      ok: false,
      error: { code: "VALIDATION_FAILED", message: "Couldn't create the invite.", retryable: false, reason: "account_exists" },
    });
  });

  it("passes on Brain's message for any other failure", async () => {
    brainReplies({ code: "RATE_LIMITED", message: "Too many invites. Try again shortly." }, 429);
    expect(await createInviteAction({ email: "a@example.com", role: "member", department: "support" })).toEqual({
      ok: false,
      error: { code: "RATE_LIMITED", message: "Too many invites. Try again shortly.", retryable: true },
    });
  });

  it.each([
    ["an internal error", { code: "INTERNAL_ERROR", message: "The worker is not configured to serve this environment." }, 500],
    ["Brain unavailable", { code: "UNAVAILABLE", message: "Identity verification is temporarily unavailable." }, 503],
  ] as const)("says its own failure for %s, never Brain's text", async (_case, body, status) => {
    brainReplies(body, status);
    const result = await createInviteAction({ email: "a@example.com", role: "member", department: "support" });
    expect(result).toMatchObject({ ok: false, error: { message: "Couldn't create the invite." } });
  });
});

describe("createResetLinkAction", () => {
  it("returns the link Brain made for that person, and says why it was refused", async () => {
    brainReplies({ url: "/reset/abc", expiresAt: 1 }, 201);
    expect(await createResetLinkAction("p/1")).toEqual({ ok: true, data: { url: "/reset/abc", expiresAt: 1 } });
    expect(new URL(brainFetch.mock.lastCall![0].url).pathname).toBe("/admin/people/p%2F1/reset-link");
    brainReplies({ code: "CONFLICT", message: "Change your own password in Settings, Account.", reason: "own_password" }, 409);
    expect(await createResetLinkAction("p_1")).toEqual({
      ok: false,
      error: { code: "CONFLICT", message: "Change your own password in Settings, Account.", reason: "own_password" },
    });
  });
});

describe("renewInviteAction", () => {
  it("says its own failure for an internal error and Brain's message for a refusal it can name", async () => {
    brainReplies({ code: "INTERNAL_ERROR", message: "The request could not be completed." }, 500);
    expect(await renewInviteAction("i_1")).toEqual({ ok: false, error: { code: "INTERNAL_ERROR", message: "Couldn't make a new link." } });
    brainReplies({ code: "NOT_FOUND", message: "That resource was not found." }, 404);
    expect(await renewInviteAction("i_1")).toEqual({ ok: false, error: { code: "NOT_FOUND", message: "That resource was not found." } });
  });
});
