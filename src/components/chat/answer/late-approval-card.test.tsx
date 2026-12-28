import { act, render, screen } from "@testing-library/react";
import { Suspense } from "react";
import { beforeEach, expect, it, vi } from "vitest";

// Vitest resolves the pages router's dynamic, which never suspends. The app runs this one.
vi.mock("next/dynamic", () => import("next/dist/api/app-dynamic"));

beforeEach(() => {
  vi.resetModules();
});

/** A saved chat: the nearest boundary around the answer is the shell's, around the whole page. */
async function chat() {
  const { ApprovalCard, fetchApprovalCard } = await import("./late-approval-card");
  const page = (card: boolean) => (
    <Suspense fallback={<p>Page skeleton</p>}>
      <p>The chat</p>
      {card ? <ApprovalCard approval={{ status: "denied" }} /> : null}
    </Suspense>
  );
  const view = render(page(false));
  return { fetchApprovalCard, propose: () => view.rerender(page(true)) };
}

const card = () => screen.queryByText("Denied. Nothing was run.");

it("draws a ticket proposed live at once when its code is here, and never hides the chat", async () => {
  const { fetchApprovalCard, propose } = await chat();
  await fetchApprovalCard();
  propose();
  expect(card()).toBeInTheDocument();
  expect(screen.getByText("The chat")).toBeVisible();
  expect(screen.queryByText("Page skeleton")).toBeNull();
});

it("keeps the chat on screen while the card's code is still on its way", async () => {
  const { propose } = await chat();
  propose();
  expect(screen.getByText("The chat")).toBeVisible();
  expect(screen.queryByText("Page skeleton")).toBeNull();
  await act(async () => {
    await import("./approval-card");
  });
  await vi.waitFor(() => expect(card()).toBeInTheDocument());
});
