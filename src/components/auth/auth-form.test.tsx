import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AuthForm } from "@/components/auth/auth-form";
import { DEFAULT_WORKSPACE_BRANDING } from "@/lib/workspace-branding";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

afterEach(() => vi.unstubAllGlobals());

describe("AuthForm", () => {
  it("signs in only: no signup link, and points people to an invite", () => {
    render(<AuthForm branding={DEFAULT_WORKSPACE_BRANDING} />);
    expect(screen.getByRole("heading", { name: "Sign in to Brightwell" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Create account" })).toBeNull();
    expect(screen.queryByLabelText("Signup code")).toBeNull();
    expect(screen.getByText("No account yet? Ask your admin for an invite.")).toBeInTheDocument();
  });

  it("names the workspace's saved company and product", () => {
    render(<AuthForm branding={{ companyName: "Acme Corp", productName: "Acme Brain" }} />);
    expect(screen.getByRole("heading", { name: "Sign in to Acme Corp" })).toBeInTheDocument();
    expect(screen.getByLabelText("Acme Brain")).toHaveTextContent("Acme Brain");
    expect(screen.getByText("Acme Corp")).toBeInTheDocument();
  });

  it("toggles password visibility", () => {
    render(<AuthForm branding={DEFAULT_WORKSPACE_BRANDING} />);
    const password = screen.getByLabelText("Password");
    expect(password).toHaveAttribute("type", "password");
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(password).toHaveAttribute("type", "text");
  });

  it("shows the server error under the password field", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ message: "Wrong email or password." }), { status: 401 })),
    );
    render(<AuthForm branding={DEFAULT_WORKSPACE_BRANDING} />);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b.co" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Password")).toHaveAccessibleDescription("Wrong email or password."),
    );
    expect(screen.getByLabelText("Password")).toBeInvalid();
  });

  it("announces a failed sign-in to screen readers", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ message: "Wrong email or password." }), { status: 401 })),
    );
    render(<AuthForm branding={DEFAULT_WORKSPACE_BRANDING} />);
    expect(screen.getByRole("alert")).toBeEmptyDOMElement();
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b.co" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Wrong email or password."),
    );
  });
});
