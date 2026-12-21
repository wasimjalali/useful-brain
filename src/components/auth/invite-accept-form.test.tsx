import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_WORKSPACE_BRANDING } from "@/lib/workspace-branding";

import { InviteAcceptForm } from "./invite-accept-form";
import { OFFLINE_MESSAGE, UNAVAILABLE_MESSAGE } from "./sign-in-error";

const push = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));
vi.mock("next/script", () => ({ default: () => null }));

afterEach(() => {
  vi.unstubAllGlobals();
  delete window.turnstile;
  push.mockClear();
  refresh.mockClear();
});

function fill() {
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Ana Lima" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "long-enough-1" } });
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
}

describe("InviteAcceptForm", () => {
  it("names the workspace's saved company", () => {
    render(<InviteAcceptForm branding={{ companyName: "Acme Corp", productName: "Acme Brain" }} token="t0ken" turnstileSiteKey={null} />);
    expect(screen.getByText("Acme Corp")).toBeInTheDocument();
    expect(screen.getByLabelText("Acme Brain")).toBeInTheDocument();
  });

  it("posts token, name and password then goes to chat", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<InviteAcceptForm branding={DEFAULT_WORKSPACE_BRANDING} token="t0ken" turnstileSiteKey={null} />);
    fill();
    await waitFor(() => expect(push).toHaveBeenCalledWith("/chat"));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/auth/invite");
    expect(JSON.parse(init.body as string)).toEqual({ token: "t0ken", name: "Ana Lima", password: "long-enough-1" });
  });

  it("shows one generic message for an invalid, expired or used link", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ message: "This invite link is no longer valid." }), { status: 400 })));
    render(<InviteAcceptForm branding={DEFAULT_WORKSPACE_BRANDING} token="t0ken" turnstileSiteKey={null} />);
    fill();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("This invite link is no longer valid."));
    expect(screen.getByLabelText("Password")).toHaveAccessibleDescription("This invite link is no longer valid.");
    expect(push).not.toHaveBeenCalled();
  });

  it.each([
    ["the connection drops", async () => { throw new TypeError("net"); }, OFFLINE_MESSAGE],
    ["the service is down", async () => new Response(JSON.stringify({ message: "x" }), { status: 503 }), UNAVAILABLE_MESSAGE],
  ])("doesn't call a good link invalid when %s", async (_case, respond, message) => {
    vi.stubGlobal("fetch", vi.fn(respond));
    render(<InviteAcceptForm branding={DEFAULT_WORKSPACE_BRANDING} token="t0ken" turnstileSiteKey={null} />);
    fill();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(message));
    expect(screen.queryByText("This invite link is no longer valid.")).toBeNull();
  });

  it("toggles password visibility", () => {
    render(<InviteAcceptForm branding={DEFAULT_WORKSPACE_BRANDING} token="t" turnstileSiteKey={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(screen.getByLabelText("Password")).toHaveAttribute("type", "text");
  });

  it("says the 12 character rule before typing, and refuses a short password without a request", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<InviteAcceptForm branding={DEFAULT_WORKSPACE_BRANDING} token="t" turnstileSiteKey={null} />);
    const password = screen.getByLabelText("Password");
    expect(password).toHaveAttribute("minLength", "12");
    expect(password).toHaveAccessibleDescription("At least 12 characters");
    fireEvent.change(password, { target: { value: "short" } });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(password).toHaveAccessibleDescription("Use at least 12 characters.");
    expect(password).toHaveFocus();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says it's creating the account while the request runs", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    render(<InviteAcceptForm branding={DEFAULT_WORKSPACE_BRANDING} token="t" turnstileSiteKey={null} />);
    fill();
    expect(await screen.findByRole("button", { name: "Creating account" })).toBeDisabled();
  });

  it("sends an invite Turnstile token once Cloudflare issues one", async () => {
    let options: Record<string, unknown> = {};
    window.turnstile = {
      render: vi.fn((_el: HTMLElement, opts: Record<string, unknown>) => {
        options = opts;
        return "widget-1";
      }),
      reset: vi.fn(),
      remove: vi.fn(),
    };
    const fetchMock = vi.fn(async () => new Response("{}", { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<InviteAcceptForm branding={DEFAULT_WORKSPACE_BRANDING} token="t0ken" turnstileSiteKey="site-key" />);
    expect(options).toMatchObject({ sitekey: "site-key", action: "invite" });
    expect(screen.getByRole("button", { name: "Create account" })).toBeDisabled();
    act(() => (options.callback as (token: string) => void)("tok"));
    fill();
    await waitFor(() => expect(push).toHaveBeenCalledWith("/chat"));
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({
      token: "t0ken",
      name: "Ana Lima",
      password: "long-enough-1",
      turnstileToken: "tok",
    });
  });
});
