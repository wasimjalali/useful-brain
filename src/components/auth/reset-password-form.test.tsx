import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_WORKSPACE_BRANDING } from "@/lib/workspace-branding";

import { ResetPasswordForm } from "./reset-password-form";
import { OFFLINE_MESSAGE } from "./sign-in-error";

const fullLoad = vi.hoisted(() => vi.fn());
vi.mock("@/lib/full-load", () => ({ fullLoad }));
vi.mock("next/script", () => ({ default: () => null }));

afterEach(() => {
  vi.unstubAllGlobals();
  delete window.turnstile;
  fullLoad.mockClear();
});

function save(password = "long-enough-1") {
  fireEvent.change(screen.getByLabelText("New password"), { target: { value: password } });
  fireEvent.click(screen.getByRole("button", { name: "Save password" }));
}

const mount = (siteKey: string | null = null) =>
  render(<ResetPasswordForm branding={DEFAULT_WORKSPACE_BRANDING} email="ana@acme.test" token="t0ken" turnstileSiteKey={siteKey} />);

describe("ResetPasswordForm", () => {
  it("saves the new password, then sends the person to sign in with it", async () => {
    const fetchMock = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    mount();
    save();
    expect(await screen.findByRole("heading", { name: "Your password is changed" })).toBeInTheDocument();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/auth/reset");
    expect(JSON.parse(init.body as string)).toEqual({ token: "t0ken", password: "long-enough-1" });
    const next = screen.getByRole("button", { name: "Go to sign-in" });
    // What a screen reader says when focus lands there.
    expect(next).toHaveFocus();
    expect(next).toHaveAccessibleDescription(/^Your password is changed.*connected apps included/);
    fireEvent.click(next);
    expect(fullLoad).toHaveBeenCalledWith("/login");
  });

  it("says whose password it is, to the person and their password manager, and starts at the password", () => {
    mount();
    const account = screen.getByLabelText("Email");
    expect(account).toHaveValue("ana@acme.test");
    expect(account).toHaveAttribute("readonly");
    expect(account).toHaveAttribute("autocomplete", "username");
    expect(screen.getByLabelText("New password")).toHaveFocus();
    expect(screen.getByText("Saving it signs you out on every device and disconnects any apps you connected.")).toBeInTheDocument();
  });

  it("says the 12 character rule before typing, and refuses a short password without a request", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    mount();
    expect(screen.getByLabelText("New password")).toHaveAccessibleDescription("At least 12 characters");
    save("short");
    expect(screen.getByLabelText("New password")).toHaveAccessibleDescription("Use at least 12 characters.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["the link was used meanwhile", async () => Response.json({ message: "This reset link is no longer valid." }, { status: 400 }), "This reset link is no longer valid."],
    ["the connection drops", async () => { throw new TypeError("net"); }, OFFLINE_MESSAGE],
  ])("says so and keeps the form when %s", async (_case, respond, message) => {
    vi.stubGlobal("fetch", vi.fn(respond));
    mount();
    save();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(message));
    expect(screen.getByLabelText("New password")).toHaveFocus();
  });

  it("asks Cloudflare for a reset check, not an invite's", async () => {
    let options: Record<string, unknown> = {};
    window.turnstile = {
      render: vi.fn((_el: HTMLElement, opts: Record<string, unknown>) => {
        options = opts;
        return "widget-1";
      }),
      reset: vi.fn(),
      remove: vi.fn(),
    };
    const fetchMock = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    mount("site-key");
    expect(options).toMatchObject({ action: "reset" });
    expect(screen.getByRole("button", { name: "Save password" })).toBeDisabled();
    act(() => (options.callback as (token: string) => void)("tok"));
    save();
    await screen.findByRole("heading", { name: "Your password is changed" });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ token: "t0ken", password: "long-enough-1", turnstileToken: "tok" });
  });
});
