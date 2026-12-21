import { beforeEach, describe, expect, it, vi } from "vitest";

const loadConversationViewAction = vi.fn();
const renameConversationAction = vi.fn();
const deleteConversationAction = vi.fn();
vi.mock("@/app/chat-actions", () => ({ loadConversationViewAction: (id: string) => loadConversationViewAction(id) }));
vi.mock("@/app/actions", () => ({
  renameConversationAction: (...args: unknown[]) => renameConversationAction(...args),
  deleteConversationAction: (...args: unknown[]) => deleteConversationAction(...args),
}));

import { DELETE, GET, PATCH } from "./route";

const context = { params: Promise.resolve({ id: "c1" }) };
const URL_ = "http://web.test/api/conversations/c1";
const patch = (body: string, headers: Record<string, string> = {}) =>
  PATCH(
    new Request(URL_, {
      method: "PATCH",
      headers: { "content-type": "application/json", origin: "http://web.test", host: "web.test", ...headers },
      body,
    }),
    context,
  );

beforeEach(() => {
  vi.clearAllMocks();
  renameConversationAction.mockResolvedValue({ ok: true, data: { title: "Leave" } });
});

it("GET returns the saved chat's result, never cached", async () => {
  loadConversationViewAction.mockResolvedValue({ ok: false, error: { code: "NOT_FOUND", message: "Gone.", retryable: false } });
  const response = await GET(new Request(URL_), context);
  expect(loadConversationViewAction).toHaveBeenCalledWith("c1");
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
});

describe("PATCH", () => {
  it("renames with the cleaned name", async () => {
    const response = await patch(JSON.stringify({ title: "  Leave\n" }));
    expect(await response.json()).toEqual({ ok: true, data: { title: "Leave" } });
    expect(renameConversationAction).toHaveBeenCalledWith("c1", "Leave");
  });

  it("refuses another origin, a form post, a bad name and a broken body without asking Brain", async () => {
    const good = JSON.stringify({ title: "Leave" });
    expect((await patch(good, { origin: "https://evil.example" })).status).toBe(403);
    expect((await patch(good, { "content-type": "text/plain" })).status).toBe(403);
    expect((await patch(JSON.stringify({ title: " " }))).status).toBe(400);
    expect((await patch("{nope")).status).toBe(400);
    expect(renameConversationAction).not.toHaveBeenCalled();
  });
});

describe("DELETE", () => {
  const remove = (headers: Record<string, string> = {}) =>
    DELETE(
      new Request(URL_, {
        method: "DELETE",
        headers: { "content-type": "application/json", origin: "http://web.test", host: "web.test", ...headers },
      }),
      context,
    );

  it("deletes the chat and passes on Brain's answer", async () => {
    deleteConversationAction.mockResolvedValue({ ok: true, data: null });
    const response = await remove();
    expect(await response.json()).toEqual({ ok: true, data: null });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(deleteConversationAction).toHaveBeenCalledExactlyOnceWith("c1");
  });

  it("refuses another origin and a request without the JSON type, without asking Brain", async () => {
    expect((await remove({ origin: "https://evil.example" })).status).toBe(403);
    expect((await remove({ "content-type": "text/plain" })).status).toBe(403);
    expect(deleteConversationAction).not.toHaveBeenCalled();
  });
});
