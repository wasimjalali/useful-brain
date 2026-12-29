import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Dialog, DialogContent } from "@/components/ui/dialog";
import type { ConflictSideView } from "@/lib/contracts/to-fix";

import { ConflictForm } from "./conflict-dialog";

const side = (id: string, text: string, from: string, to: string): ConflictSideView => ({
  document: { id, title: id, fileName: `${id}.md`, synced: false, inDraft: true },
  effectiveDate: null,
  section: "Section",
  text,
  start: text.indexOf(from),
  end: text.indexOf(to) + to.length,
});

function show(a: ConflictSideView) {
  const conflict = { kind: "conflict" as const, id: "cf", difference: "They differ", a, b: side("B", "Other.", "Other", "Other"), people: 0, foundAt: 0 };
  render(
    <Dialog open>
      <DialogContent aria-describedby={undefined}>
        <ConflictForm busy={false} conflict={conflict} error={null} onFix={vi.fn()} onNotAConflict={vi.fn()} />
      </DialogContent>
    </Dialog>,
  );
}

const passageBox = () => screen.getByRole("region", { name: "A" }).querySelector("blockquote")!;

/** The passage as the renderer shows it: its box and its marked words. */
async function passage(text: string, from: string, to = from) {
  show(side("A", text, from, to));
  const box = passageBox();
  // The renderer arrives after the window.
  await waitFor(() => expect(box.querySelector("[data-look] mark")).not.toBeNull(), { timeout: 10_000 });
  return { box, marked: [...box.querySelectorAll("mark")].map((mark) => mark.textContent).join("") };
}

describe("the passages in Compare", () => {
  it.each([
    ["bold inside the marked words", "Close it after **10 business days** of silence.", "after **10", "silence", "after 10 business days of silence"],
    ["marked words that start inside bold", "Close after **10 business days** of silence.", "business", "silence", "business days of silence"],
    ["marked words that end inside bold", "Close after **10 business days** of silence.", "after", "business", "after 10 business"],
    ["a list line", "- Reply in **2 days**\n- Close after **10 days**", "Close after **10 days**", "Close after **10 days**", "Close after 10 days"],
    ["a table row", "| Ticket | Closes |\n| --- | --- |\n| No reply | **7 days** |", "No reply | **7 days**", "No reply | **7 days**", "No reply7 days"],
    ["a link", "See [the closure rule](https://example.com/rule): 7 days.", "[the closure rule](https://example.com/rule): 7 days", "[the closure rule](https://example.com/rule): 7 days", "the closure rule: 7 days"],
  ])("shows %s without Markdown marks and keeps the clash marked", async (_name, text, from, to, expected) => {
    const { box, marked } = await passage(text, from, to);
    expect(box.textContent).not.toMatch(/\*\*|\||\]\(|^- /);
    expect(marked).toBe(expected);
  });

  it.each([
    ["a fenced code block", "```\ntimeout = 7\n```\nEnd.", "timeout = 7"],
    ["an indented code block", "Steps:\n\n    - Close after 7 days", "Close after 7 days"],
    ["a one-line HTML block", "<div>Close after 7 days</div>", "7 days"],
    ["a passage that starts inside a fence", "a = 1\n```\nClose after 7 days.", "7 days"],
  ])("shows the passage as written when the renderer can't mark %s", async (_name, text, words) => {
    const conflict = side("A", text, words, words);
    show(conflict);
    const box = passageBox();
    await waitFor(() => expect(box.querySelector("[data-look]")).toBeNull(), { timeout: 10_000 });
    expect([...box.querySelectorAll("mark")].map((mark) => mark.textContent)).toEqual([words]);
    expect(box.textContent).toBe(text);
    expect(box.querySelector(".invisible")).toBeNull();
  });

  it("shows HTML in a passage as words", async () => {
    const { box } = await passage('Close after <img src="x" onerror="alert(1)"> 7 days.', "7 days");
    expect(box.querySelector("img")).toBeNull();
    expect(box.textContent).toContain("<img");
  });
});
