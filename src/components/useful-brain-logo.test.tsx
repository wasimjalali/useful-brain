import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { MARK_VIEWBOX, UsefulBrainAvatar, UsefulBrainLogo, UsefulBrainMark } from "./useful-brain-logo";

describe("UsefulBrainLogo", () => {
  it("renders the mark and wordmark lockup", () => {
    render(<UsefulBrainLogo />);
    expect(screen.getByLabelText("Useful Brain")).toBeInTheDocument();
    expect(screen.getByText("Useful Brain")).toBeInTheDocument();
  });

  it("sets the wordmark in the brand serif and names the workspace", () => {
    render(<UsefulBrainLogo name="Brightwell Brain" />);
    expect(screen.getByLabelText("Brightwell Brain")).toBeInTheDocument();
    expect(screen.getByText("Brightwell Brain").className).toContain("font-(family-name:--app-font-brand)");
  });

  it("hides the wordmark when compact", () => {
    render(<UsefulBrainLogo compact />);
    expect(screen.getByLabelText("Useful Brain")).toBeInTheDocument();
    expect(screen.queryByText("Useful Brain")).not.toBeInTheDocument();
  });

  it("draws two pages, the right one mirrored across the spine", () => {
    const { container } = render(<UsefulBrainMark />);
    const svg = container.querySelector("svg");
    expect(svg).toHaveAttribute("viewBox", MARK_VIEWBOX);
    const [left, right] = Array.from(svg?.querySelectorAll("path") ?? []);
    expect(left.getAttribute("d")).toBe(right.getAttribute("d"));
    expect(left).not.toHaveAttribute("transform");
    expect(right).toHaveAttribute("transform", "matrix(-1 0 0 1 56 0)");
    expect(left).toHaveAttribute("fill", "var(--foreground)");
  });

  it("places the inverted mark on a brand tile for avatars", () => {
    const { container } = render(<UsefulBrainAvatar />);
    expect(container.querySelector(".bg-primary")).toBeInTheDocument();
    expect(container.querySelector("svg")).toHaveAttribute("viewBox", MARK_VIEWBOX);
    expect(container.querySelector("path")).toHaveAttribute("fill", "var(--primary-foreground)");
  });
});
