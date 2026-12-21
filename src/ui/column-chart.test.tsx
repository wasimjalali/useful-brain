import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ColumnChart, type ChartColumn } from "./column-chart";

const column = (id: string, over: Partial<ChartColumn> = {}): ChartColumn => ({
  id,
  percent: 50,
  value: `Value ${id}`,
  name: `Name ${id}`,
  ...over,
});

describe("ColumnChart", () => {
  it("reads as a list of every value and name, without opening a hint", () => {
    render(<ColumnChart columns={[column("a"), column("b"), column("c")]} label="Trend" />);
    const items = within(screen.getByRole("list", { name: "Trend" })).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual(["Value a, Name a", "Value b, Name b", "Value c, Name c"]);
  });

  it("keeps a column inside its track whatever the value", () => {
    const { container } = render(<ColumnChart columns={[column("a", { percent: -5 }), column("b", { percent: 140 })]} label="Trend" />);
    const heights = [...container.querySelectorAll<HTMLElement>("[data-slot=column-fill]")].map((fill) => fill.style.height);
    expect(heights).toEqual(["0%", "100%"]);
  });

  it("opens a column's hint from the keyboard when it's a link", async () => {
    render(<ColumnChart columns={[column("a", { href: "/a" }), column("b", { href: "/b" })]} label="Trend" />);
    fireEvent.focus(screen.getByRole("link", { name: "Value a, Name a" }));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Value a");
  });
});
