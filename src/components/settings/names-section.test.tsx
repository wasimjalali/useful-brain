import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { NamesSection } from "@/components/settings/names-section";
import { WorkspaceBrandingProvider } from "@/components/shell/workspace-branding";
import type { WorkspaceBranding, WorkspaceNames } from "@/lib/workspace-branding";

const BRIGHTWELL: WorkspaceBranding = { companyName: "Brightwell", productName: "Useful Brain", sample: false };

function setup(onSave: (names: WorkspaceNames) => Promise<string | null>, saved = BRIGHTWELL) {
  function Host() {
    const [branding, setBranding] = useState(saved);
    return (
      <WorkspaceBrandingProvider value={branding}>
        <NamesSection
          onSave={async (names) => {
            const failed = await onSave(names);
            if (failed === null) setBranding({ ...names, sample: false });
            return failed;
          }}
        />
      </WorkspaceBrandingProvider>
    );
  }
  render(<Host />);
}
const company = () => screen.getByLabelText("Company");
const type = (value: string) => fireEvent.change(company(), { target: { value } });

describe("the company's and the app's names", () => {
  it("offers Save once a name changed, checks as they type and saves trimmed names", async () => {
    let finish: (message: string | null) => void = () => {};
    const onSave = vi.fn(() => new Promise<string | null>((done) => (finish = done)));
    setup(onSave);
    expect(company()).toHaveValue("Brightwell");
    expect(screen.getByLabelText("App name")).toHaveValue("Useful Brain");
    expect(screen.queryByRole("button")).toBeNull();

    type("   ");
    expect(company()).toHaveAccessibleDescription("Company name is required.");
    expect(screen.getByRole("button", { name: "Save names" })).toBeDisabled();

    type("  Acme Corp ");
    fireEvent.click(screen.getByRole("button", { name: "Save names" }));
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ companyName: "Acme Corp", productName: "Useful Brain" });
    expect(screen.getByRole("button", { name: "Saving" })).toBeDisabled();

    await act(async () => finish("Couldn't save the names. Try again."));
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't save the names. Try again.");
    fireEvent.click(screen.getByRole("button", { name: "Save names" }));
    await act(async () => finish(null));
    expect(screen.queryByRole("alert")).toBeNull();
    // Save went with its focus, so the field takes it.
    expect(screen.queryByRole("button")).toBeNull();
    expect(company()).toHaveValue("Acme Corp");
    expect(company()).toHaveFocus();
  });

  it("keeps what's typed while a save runs, and the place it's typed in", async () => {
    let finish: (message: string | null) => void = () => {};
    const onSave = vi.fn(() => new Promise<string | null>((done) => (finish = done)));
    setup(onSave);
    const app = screen.getByLabelText("App name");
    type(" Acme Corp ");
    fireEvent.click(screen.getByRole("button", { name: "Save names" }));
    app.focus();
    fireEvent.change(app, { target: { value: "Acme Brain" } });
    await act(async () => finish(null));
    expect(company()).toHaveValue("Acme Corp");
    expect(app).toHaveValue("Acme Brain");
    expect(app).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "Save names" }));
    expect(onSave).toHaveBeenLastCalledWith({ companyName: "Acme Corp", productName: "Acme Brain" });
    // The field that was just saved, typed in again.
    fireEvent.change(app, { target: { value: "Acme Brain 2" } });
    await act(async () => finish(null));
    expect(app).toHaveValue("Acme Brain 2");
    expect(screen.getByRole("button", { name: "Save names" })).toBeEnabled();
  });

  it("draws the sign-in page with the names as they're typed", () => {
    setup(vi.fn());
    type("Acme Corp");
    fireEvent.change(screen.getByLabelText("App name"), { target: { value: "Acme Brain" } });
    const picture = document.querySelector(".ub-set-pic")!;
    expect(picture).toHaveAttribute("aria-hidden", "true");
    expect(picture).toHaveTextContent("Acme BrainSign in to Acme Corp");
  });

  it("asks a company without a name for one, and calls nothing a mistake yet", () => {
    setup(vi.fn(), { companyName: null, productName: "Useful Brain", sample: false });
    expect(company()).toHaveValue("");
    expect(company()).toHaveAttribute("placeholder", "Your company's name");
    expect(company()).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByRole("button")).toBeNull();
    expect(document.querySelector(".ub-set-pic")).toHaveTextContent("Sign in to Useful Brain");
  });

  it("stops Saving and says so when the save call itself rejects", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    setup(() => Promise.reject(new Error("network down")));
    type("Acme Corp");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Save names" })));
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't save the names. Try again.");
    expect(screen.getByRole("button", { name: "Save names" })).toBeEnabled();
  });
});
