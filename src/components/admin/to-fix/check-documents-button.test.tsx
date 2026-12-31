import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { actionFailure, actionSuccess, AppError } from "@/lib/rag/app-errors";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
const checkDocumentsAction = vi.hoisted(() => vi.fn());
vi.mock("@/app/admin-to-fix-actions", () => ({ checkDocumentsAction }));

import { CheckDocumentsButton } from "./check-documents-button";

beforeEach(() => refresh.mockClear());
afterEach(() => vi.useRealTimers());

const start = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Check documents" }));
  const dialog = screen.getByRole("alertdialog");
  expect(dialog).toHaveTextContent("It spends model usage and takes a few minutes.");
  await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Check documents" }).at(-1)!));
};

it("says what a check takes before it starts one, and why it's refused", async () => {
  checkDocumentsAction.mockResolvedValueOnce(
    actionFailure(new AppError("VALIDATION_FAILED", "Today's checks are used up. Try again tomorrow.", false), { code: "INTERNAL_ERROR", message: "", retryable: true }),
  );
  render(<CheckDocumentsButton check={{ running: false, label: "Checked yesterday" }} />);
  expect(screen.getByRole("status")).toHaveTextContent("Checked yesterday");
  await start();
  expect(screen.getByRole("alert")).toHaveTextContent("Today's checks are used up. Try again tomorrow.");
  expect(refresh).not.toHaveBeenCalled();
  checkDocumentsAction.mockResolvedValueOnce(actionSuccess({ check: { status: "running", at: 1, partial: false } }));
  await start();
  expect(checkDocumentsAction).toHaveBeenLastCalledWith(null);
  expect(refresh).toHaveBeenCalledOnce();
});

it("offers Sign in when the session ended", async () => {
  checkDocumentsAction.mockResolvedValueOnce(
    actionFailure(new AppError("AUTH_REQUIRED", "Sign in to continue.", false), { code: "INTERNAL_ERROR", message: "", retryable: true }),
  );
  render(<CheckDocumentsButton check={{ running: false, label: "Checked yesterday" }} />);
  await start();
  expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
});

it("keeps the page fresh while one runs, and starts no other", () => {
  vi.useFakeTimers();
  const { rerender } = render(<CheckDocumentsButton check={{ running: true, label: "This takes a few minutes" }} />);
  expect(screen.getByRole("button", { name: "Checking documents" })).toBeDisabled();
  vi.advanceTimersByTime(10_000);
  expect(refresh).toHaveBeenCalledTimes(2);
  rerender(<CheckDocumentsButton check={{ running: false, label: "Checked today" }} />);
  vi.advanceTimersByTime(10_000);
  expect(refresh).toHaveBeenCalledTimes(2);
});
