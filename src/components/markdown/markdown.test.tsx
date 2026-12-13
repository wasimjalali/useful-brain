import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Markdown } from "./markdown";

describe("Markdown", () => {
  it("draws a GFM table, lists, bold and code on our classes", () => {
    const text = [
      "Plans by **seat**:",
      "",
      "| Plan | Seats | CAD |",
      "|---|---|---|",
      "| Relay Premium | 25 | 3,264 |",
      "",
      "- one",
      "- two",
      "",
      "1. first",
      "2. second",
      "",
      "Run `npm ci` first.",
      "",
      "```sh",
      "npm ci",
      "```",
    ].join("\n");
    const { container } = render(<Markdown look="reader" text={text} />);
    const table = container.querySelector("table");
    expect(table).not.toBeNull();
    expect([...container.querySelectorAll("th")].map((th) => th.textContent)).toEqual(["Plan", "Seats", "CAD"]);
    expect([...container.querySelectorAll("td")].map((td) => td.dataset.cell)).toEqual(["text", "number", "number"]);
    expect(container.querySelectorAll("ul > li")).toHaveLength(2);
    expect(container.querySelectorAll("ol > li")).toHaveLength(2);
    expect(container.querySelector("strong")?.textContent).toBe("seat");
    expect(container.querySelector("[data-slot=code-block-content]")?.textContent).toBe("npm ci");
    expect(container.textContent).not.toContain("|---|");
  });
});
