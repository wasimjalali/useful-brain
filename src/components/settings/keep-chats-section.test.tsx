import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { KeepChatsSection } from "@/components/settings/keep-chats-section";
import type { ChatRetention } from "@/lib/contracts/chat-retention";

const wouldDelete = { 12: { chats: 0, requests: 0 }, 6: { chats: 1, requests: 0 }, 3: { chats: 9, requests: 2 } };

function setup(months: ChatRetention, onSet = vi.fn(async (): Promise<string | null> => null)) {
  render(<KeepChatsSection chats={{ months, wouldDelete }} onSet={onSet} />);
  return onSet;
}
const choice = (name: string) => screen.getByRole("radio", { name });
const pick = (name: string) => act(async () => void fireEvent.click(choice(name)));
/** The ages the picture strikes through. */
const struck = () => [...document.querySelectorAll('.ub-set-ages [data-off="true"]')].map((age) => age.textContent);

describe("Keep chats", () => {
  it.each([
    [null, "12 months", "No chat or document request is that old now.", "Keep for 12 months"],
    [12, "6 months", "1 chat is older than that now and will be deleted in the next minutes, for everyone, files in chats included.", "Delete 1 chat"],
    [12, "3 months", "9 chats and 2 requests are older than that now and will be deleted", "Delete 9 chats and 2 requests"],
  ] as const)("from %s to %s says how many chats go and saves only after the yes", async (from, label, says, yes) => {
    const onSet = setup(from);
    await pick(label);
    expect(screen.getByRole("alertdialog", { name: `Keep chats for ${label}?` })).toHaveTextContent(says);
    expect(onSet).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: yes }));
    });
    expect(onSet).toHaveBeenCalledWith(Number.parseInt(label, 10));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("counts requests alone, and mentions no file then", async () => {
    render(<KeepChatsSection chats={{ months: null, wouldDelete: { ...wouldDelete, 3: { chats: 0, requests: 1 } } }} onSet={vi.fn(async () => null)} />);
    await pick("3 months");
    const dialog = screen.getByRole("alertdialog", { name: "Keep chats for 3 months?" });
    expect(dialog).toHaveTextContent("1 request is older than that now and will be deleted in the next minutes, for everyone. This can't be undone.");
    expect(screen.getByRole("button", { name: "Delete 1 request" })).toBeInTheDocument();
  });

  it("the picture shows what a shorter time would delete while it asks, and goes back on Cancel", async () => {
    const onSet = setup(12);
    expect(struck()).toEqual(["14 months"]);
    await pick("3 months");
    expect(struck()).toEqual(["4 months", "8 months", "14 months"]);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Cancel" })));
    expect(onSet).not.toHaveBeenCalled();
    expect(struck()).toEqual(["14 months"]);
    expect(choice("12 months")).toHaveAttribute("aria-checked", "true");
  });

  it("shows the pick at once, as saving, and goes back with the reason when it fails", async () => {
    let answer: (problem: string | null) => void = () => {};
    const onSet = setup(3, vi.fn(() => new Promise<string | null>((resolve) => (answer = resolve))));
    // A longer time deletes nothing, so it's saved without asking.
    await pick("Always");
    expect(onSet).toHaveBeenCalledExactlyOnceWith(null);
    expect(choice("Always")).toHaveAttribute("aria-checked", "true");
    expect(struck()).toEqual([]);
    expect(screen.getByRole("status")).toHaveTextContent("Saving");
    await act(async () => answer("Couldn't change how long chats are kept. Try again."));
    expect(choice("3 months")).toHaveAttribute("aria-checked", "true");
    expect(struck()).toEqual(["4 months", "8 months", "14 months"]);
    expect(screen.getByRole("status")).toHaveTextContent("Document requests go after the same time.");
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't change how long chats are kept. Try again.");
  });

  it("arrow keys move through the times without picking one, so passing a shorter one asks nothing", async () => {
    const onSet = setup(null);
    choice("Always").focus();
    fireEvent.keyDown(choice("Always"), { key: "ArrowRight" });
    await waitFor(() => expect(choice("12 months")).toHaveFocus());
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onSet).not.toHaveBeenCalled();
  });

  it("says what the demo does, with nothing to choose", () => {
    render(<KeepChatsSection chats={null} onSet={vi.fn()} />);
    expect(screen.getByText("This demo deletes each visitor's chats after a day.")).toBeInTheDocument();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(struck()).toEqual([]);
    expect(document.querySelector(".ub-set-ages")).toHaveTextContent("Just now");
  });
});
