import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ChatRetentionGroup } from "@/components/settings/chat-retention-group";
import type { ChatRetention } from "@/lib/contracts/chat-retention";

const wouldDelete = { 12: 0, 6: 1, 3: 9 };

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
    [null, "12 months", "No chat is that old now."],
    [12, "6 months", "1 chat is older than that now and will be deleted"],
    [12, "3 months", "9 chats are older than that now and will be deleted"],
  ] as const)("from %s to %s says how many chats go and saves only after the yes", async (from, label, says) => {
    const onSet = setup(from);
    await pick(label);
    expect(screen.getByRole("alertdialog", { name: `Keep chats for ${label}?` })).toHaveTextContent(says);
    expect(onSet).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: `Keep for ${label}` }));
    });
    expect(onSet).toHaveBeenCalledWith(Number.parseInt(label, 10));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("saves a longer time at once, and says when that failed", async () => {
    const onSet = setup(3, vi.fn(async () => "Couldn't change how long chats are kept. Try again."));
    await pick("Until deleted");
    expect(onSet).toHaveBeenCalledWith(null);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't change how long chats are kept. Try again.");
  });
});
