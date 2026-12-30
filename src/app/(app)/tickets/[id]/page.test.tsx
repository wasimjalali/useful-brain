// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppError } from "@/lib/rag/app-errors";

const brainJson = vi.fn();
const redirect = vi.fn((path: string) => {
  throw new Error(`NEXT_REDIRECT:${path}`);
});
const notFound = vi.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});

vi.mock("@/lib/cf/brain-client", () => ({ brainJson: (...args: unknown[]) => brainJson(...args) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-linked-page": "/tickets/SUP-1" }) }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => redirect(path),
  notFound: () => notFound(),
  useRouter: () => ({ refresh: vi.fn() }),
}));

import TicketPage from "./page";

beforeEach(() => {
  brainJson.mockReset();
  redirect.mockClear();
  notFound.mockClear();
});

describe("ticket page", () => {
  it("sends an expired session to sign-in, which comes back to the ticket", async () => {
    brainJson.mockRejectedValue(new AppError("AUTH_REQUIRED", "Sign in.", false));
    await expect(TicketPage({ params: Promise.resolve({ id: "SUP-1" }) })).rejects.toThrow(
      `NEXT_REDIRECT:/login?${new URLSearchParams({ next: "/tickets/SUP-1" })}`,
    );
  });

  it("returns not-found for a missing ticket", async () => {
    brainJson.mockRejectedValue(new AppError("NOT_FOUND", "x", false));
    await expect(TicketPage({ params: Promise.resolve({ id: "SUP-1" }) })).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("offers Retry when the ticket can't be read", async () => {
    brainJson.mockRejectedValue(new AppError("INTERNAL_ERROR", "The request could not be completed.", true));
    render(await TicketPage({ params: Promise.resolve({ id: "SUP-1" }) }));
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load this ticket.");
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});
