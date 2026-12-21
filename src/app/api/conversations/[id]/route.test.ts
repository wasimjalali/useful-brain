import { expect, it, vi } from "vitest";

const loadConversationViewAction = vi.fn();
vi.mock("@/app/chat-actions", () => ({ loadConversationViewAction: (id: string) => loadConversationViewAction(id) }));

import { GET } from "./route";

it("GET returns the saved chat's result, never cached", async () => {
  loadConversationViewAction.mockResolvedValue({ ok: false, error: { code: "NOT_FOUND", message: "Gone.", retryable: false } });
  const response = await GET(new Request("http://web.test/api/conversations/c1"), { params: Promise.resolve({ id: "c1" }) });
  expect(loadConversationViewAction).toHaveBeenCalledWith("c1");
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
});
