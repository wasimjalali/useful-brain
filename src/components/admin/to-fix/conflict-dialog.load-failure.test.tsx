import { render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { Dialog, DialogContent } from "@/components/ui/dialog";
import type { ConflictSideView } from "@/lib/contracts/to-fix";

import { ConflictForm } from "./conflict-dialog";

// The renderer's code doesn't arrive: a deploy replaced the file, or the network dropped.
vi.mock("@/components/markdown/markdown", () => {
  throw new Error("chunk gone");
});

const side = (id: string): ConflictSideView => ({
  document: { id, title: id, fileName: `${id}.md`, synced: false, inDraft: false },
  effectiveDate: null,
  section: "Section",
  text: "Close after **7 days**.",
  start: 14,
  end: 20,
});

it("keeps the window when the renderer doesn't load, with each passage as written", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const conflict = { kind: "conflict" as const, id: "cf", difference: "They differ", a: side("A"), b: side("B"), people: 0, foundAt: 0 };
  render(
    <Dialog open>
      <DialogContent aria-describedby={undefined}>
        <ConflictForm busy={false} conflict={conflict} error={null} onFix={vi.fn()} onNotAConflict={vi.fn()} />
      </DialogContent>
    </Dialog>,
  );
  await waitFor(() => expect(logged).toHaveBeenCalledWith("Compare: the passage renderer didn't load.", expect.any(Error)));
  for (const name of ["A", "B"]) {
    const box = screen.getByRole("region", { name }).querySelector("blockquote")!;
    expect(box.textContent).toBe("Close after **7 days**.");
    expect(box.querySelector("mark")?.textContent).toBe("7 days");
    expect(box.querySelector(".invisible")).toBeNull();
    expect(screen.getByRole("button", { name: `Fix this one: ${name}` })).toBeEnabled();
  }
  logged.mockRestore();
});
