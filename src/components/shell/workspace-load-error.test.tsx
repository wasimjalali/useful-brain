import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { CHAT_UNAVAILABLE_MESSAGE } from "@/lib/rag/app-errors";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

import { WorkspaceLoadError } from "./workspace-load-error";

describe("WorkspaceLoadError", () => {
  it("offers a new chat, not Reload, for a chat that's gone or someone else's", () => {
    render(<WorkspaceLoadError message={CHAT_UNAVAILABLE_MESSAGE} />);
    expect(screen.getByRole("alert")).toHaveTextContent(CHAT_UNAVAILABLE_MESSAGE);
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    expect(push).toHaveBeenCalledWith("/chat");
  });

  it("offers Reload for a failed read", () => {
    render(<WorkspaceLoadError message="Useful Brain could not load the workspace." />);
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
  });
});
