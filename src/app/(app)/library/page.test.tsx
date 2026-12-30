// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AppError } from "@/lib/rag/app-errors";

const brainJson = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());
const fullLoad = vi.hoisted(() => vi.fn());
vi.mock("@/lib/cf/brain-client", () => ({ brainJson }));
vi.mock("@/lib/full-load", () => ({ fullLoad }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import LibraryPage from "./page";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  window.history.replaceState(null, "", "/library?doc=doc-1");
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Library page that couldn't load", () => {
  it("offers Sign in, which comes back here, when the session ended", async () => {
    brainJson.mockRejectedValue(new AppError("AUTH_REQUIRED", "Sign in to continue.", false));
    render(await LibraryPage());
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(fullLoad).toHaveBeenCalledWith(`/login?${new URLSearchParams({ next: "/library?doc=doc-1" })}`);
  });

  it("offers Retry for anything else", async () => {
    brainJson.mockRejectedValue(new AppError("INTERNAL_ERROR", "The request could not be completed.", true));
    render(await LibraryPage());
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load the Library.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refresh).toHaveBeenCalled();
  });
});
