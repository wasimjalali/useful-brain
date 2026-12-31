import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ChatRetentionGroup } from "@/components/settings/chat-retention-group";
import type { ChatRetention } from "@/lib/contracts/chat-retention";

const wouldDelete = { 12: { chats: 0, requests: 0 }, 6: { chats: 1, requests: 0 }, 3: { chats: 9, requests: 2 } };

function setup(months: ChatRetention, onSet = vi.fn(async (): Promise<string | null> => null)) {
  render(<ChatRetentionGroup chats={{ months, wouldDelete }} onSet={onSet} />);
  return onSet;
}

async function pick(label: string) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Keep chats for" }), { key: "ArrowDown" });
  await act(async () => {
    fireEvent.keyDown(screen.getByRole("option", { name: label }), { key: "Enter" });
  });
}

describe("ChatRetentionGroup", () => {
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
    render(<ChatRetentionGroup chats={{ months: null, wouldDelete: { ...wouldDelete, 3: { chats: 0, requests: 1 } } }} onSet={vi.fn(async () => null)} />);
    await pick("3 months");
    const dialog = screen.getByRole("alertdialog", { name: "Keep chats for 3 months?" });
    expect(dialog).toHaveTextContent("1 request is older than that now and will be deleted in the next minutes, for everyone. This can't be undone.");
    expect(screen.getByRole("button", { name: "Delete 1 request" })).toBeInTheDocument();
  });

  it("shows the pick at once, as saving, and goes back with the reason when it fails", async () => {
    let answer: (problem: string | null) => void = () => {};
    setup(3, vi.fn(() => new Promise<string | null>((resolve) => (answer = resolve))));
    await pick("Until deleted");
    const field = screen.getByRole("combobox", { name: "Keep chats for" });
    expect(field).toHaveTextContent("Until deleted");
    expect(field).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Saving");
    await act(async () => answer("Couldn't change how long chats are kept. Try again."));
    expect(field).toHaveTextContent("3 months");
    expect(field).toBeEnabled();
    expect(field).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("Counted from the last message. Document requests too, from when they're asked or answered.");
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't change how long chats are kept. Try again.");
  });

  it.each(["Cancel", "Delete 9 chats and 2 requests"])("gives the field the focus back after %s", async (button) => {
    setup(12);
    await pick("3 months");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: button }));
    });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByRole("combobox", { name: "Keep chats for" })).toHaveFocus();
  });

  it("saves a longer time at once, and says when that failed", async () => {
    const onSet = setup(3, vi.fn(async () => "Couldn't change how long chats are kept. Try again."));
    await pick("Until deleted");
    expect(onSet).toHaveBeenCalledWith(null);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't change how long chats are kept. Try again.");
  });
});
