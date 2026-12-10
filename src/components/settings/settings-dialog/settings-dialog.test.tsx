import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SettingsDialog } from "@/components/settings/settings-dialog";
import type { SettingsModelConfig } from "@/lib/contracts/settings-view";

const account = {
  name: "Maya Chen",
  email: "maya.chen@northwind.example",
  role: "Member",
  department: "Engineering",
  readableDocuments: 34,
};
const config: SettingsModelConfig = {
  answerModel: "@cf/deepseek-ai/deepseek-v4.1-flash-1017",
  embeddingModel: "@cf/baai/bge-m3",
  rerankerModel: "@cf/baai/bge-reranker-base",
  retrieval: "Hybrid, keyword and vector",
  passagesPerAnswer: 8,
  rerankFloor: 0.05,
  activeGeneration: "g-c305cf57",
};

function setup(over: Partial<React.ComponentProps<typeof SettingsDialog>> = {}) {
  const props = {
    account,
    isAdmin: false,
    onClose: vi.fn(),
    onSignOut: vi.fn(),
    ...over,
  };
  render(<SettingsDialog {...props} />);
  return props;
}

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.classList.remove("dark");
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

describe("SettingsDialog", () => {
  it("hides the admin group for members and refuses admin sections", () => {
    setup({ initialSection: "model" });
    expect(screen.queryByText("Admin")).toBeNull();
    expect(screen.queryByText("Model and retrieval")).toBeNull();
    expect(screen.getByText("Follows your device. Light right now.")).toBeInTheDocument();
  });

  it("changes the theme and updates the note", () => {
    setup();
    fireEvent.click(screen.getByRole("radio", { name: "Dark" }));
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(screen.getByText("Always dark, whatever your device uses.")).toBeInTheDocument();
  });

  it("shows only the readable count for members", () => {
    setup({ initialSection: "account" });
    expect(screen.getByText("Documents you can read")).toBeInTheDocument();
    expect(screen.getByText("34")).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("shows a profile header with chips and an access meter", () => {
    const props = setup({
      initialSection: "account",
      isAdmin: true,
      account: { ...account, readableDocuments: 31, totalDocuments: 62 },
    });
    expect(screen.getByText("MC")).toBeInTheDocument();
    expect(screen.getByText("Maya Chen")).toBeInTheDocument();
    expect(screen.getByText("maya.chen@northwind.example")).toBeInTheDocument();
    expect(screen.getByText("Role")).toBeInTheDocument();
    expect(screen.getByText("Department")).toBeInTheDocument();
    expect(screen.getByText("31 of 62")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Documents you can read" })).toHaveAttribute(
      "aria-valuetext",
      "31 of 62",
    );
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(props.onSignOut).toHaveBeenCalledOnce();
  });

  it("renders read-only config and connects only wired connectors for admins", () => {
    setup({
      isAdmin: true,
      config,
      connectors: [
        { id: "uploads", name: "Uploads", description: "Built in", status: "active" },
        {
          id: "github",
          name: "GitHub",
          description: "Sync a repository folder into a draft",
          status: "not_connected",
          connectable: true,
        },
        { id: "mail", name: "Mail", description: "Sends email", status: "not_connected" },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "Model and retrieval" }));
    expect(screen.getByText("Read-only")).toBeInTheDocument();
    expect(screen.queryByText("Read-only. Changes go through evals.")).toBeNull();
    expect(screen.getByText("BGE-M3")).toBeInTheDocument();
    expect(screen.getByText("@cf/baai/bge-m3")).toBeInTheDocument();
    expect(screen.getByText("DeepSeek V4.1 Flash")).toBeInTheDocument();
    expect(screen.getByText("Models")).toBeInTheDocument();
    expect(screen.getByText("Retrieval")).toBeInTheDocument();
    expect(screen.getByText("g-c305cf57")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Connectors" }));
    // One Connect button, for GitHub, and enabled. A connector nothing wires shows its status only.
    expect(screen.getAllByRole("button", { name: "Connect" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Connect" })).toBeEnabled();
    expect(screen.getAllByText("Not connected")).toHaveLength(1);
    expect(screen.getByText("Active")).toBeInTheDocument();
  });

  it("lists connectors as a grouped list with status pills", () => {
    setup({
      isAdmin: true,
      connectors: [
        { id: "desk", name: "Support desk", description: "Creates tickets, each one needs your approval", status: "connected" },
        { id: "other", name: "Other", description: "Not wired", status: "not_connected" },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "Connectors" }));
    expect(screen.getByText("Creates tickets, each one needs your approval")).toBeInTheDocument();
    expect(screen.queryByText(/create_ticket/)).toBeNull();
    expect(screen.getByText("Connected")).toBeInTheDocument();
    expect(screen.getByText("Not connected")).toBeInTheDocument();
    const rows = screen.getAllByRole("list").find((list) => list.getAttribute("data-slot") === "item-group");
    expect(rows && within(rows).getAllByRole("listitem")).toHaveLength(2);
  });

  it("shows an unknown model id once, without a second line", () => {
    setup({
      isAdmin: true,
      config: { ...config, answerModel: "@cf/acme/mystery" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Model and retrieval" }));
    expect(screen.getAllByText("@cf/acme/mystery")).toHaveLength(1);
  });

  it("shows a name that equals the email once and omits chips with no value", () => {
    setup({
      initialSection: "account",
      account: { ...account, name: account.email, role: "", department: "" },
    });
    expect(screen.getAllByText(account.email)).toHaveLength(1);
    expect(screen.queryByText("Role")).toBeNull();
    expect(screen.queryByText("Department")).toBeNull();
  });

  it("hides the meter when the total is zero", () => {
    setup({
      initialSection: "account",
      isAdmin: true,
      account: { ...account, readableDocuments: 0, totalDocuments: 0 },
    });
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("lays out as a sidebar nav, a breadcrumb and setting rows", () => {
    setup({ isAdmin: true, config });
    const nav = screen.getByRole("navigation", { name: "Settings sections" });
    expect(within(nav).getByRole("button", { name: "Appearance" })).toHaveAttribute("aria-current", "page");
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(crumbs).toHaveTextContent("SettingsAppearance");
    // The theme is one row: its title and description on the left, the control on the right.
    const row = screen.getByText("Theme").closest('[data-slot="item"]');
    expect(row).toHaveAttribute("role", "listitem");
    expect(within(row as HTMLElement).getByRole("radio", { name: "System" })).toBeInTheDocument();
    fireEvent.click(within(nav).getByRole("button", { name: "Model and retrieval" }));
    expect(within(nav).getByRole("button", { name: "Appearance" })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("heading", { name: "Model and retrieval" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByText("Rerank floor").closest('[data-slot="item"]')).toHaveTextContent("0.05");
  });

  it("closes from the close button and Escape", () => {
    const props = setup();
    fireEvent.click(screen.getByRole("button", { name: "Close settings" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(props.onClose).toHaveBeenCalledTimes(2);
  });
});
