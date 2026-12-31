import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AuthForm } from "@/components/auth/auth-form";
import { OFFLINE_MESSAGE, UNAVAILABLE_MESSAGE } from "@/components/auth/sign-in-error";
import { TURNSTILE_FAILED_MESSAGE } from "@/components/auth/use-turnstile";
import { DEFAULT_WORKSPACE_BRANDING } from "@/lib/workspace-branding";

const fullLoad = vi.hoisted(() => vi.fn());
vi.mock("@/lib/full-load", () => ({ fullLoad }));
const scriptProps: { onError?: () => void } = {};
vi.mock("next/script", () => ({
  default: (props: { onError?: () => void }) => {
    scriptProps.onError = props.onError;
    return null;
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  delete window.turnstile;
});

describe("AuthForm", () => {
  it("signs in only: no signup link, and points people to an invite", () => {
    render(<AuthForm branding={DEFAULT_WORKSPACE_BRANDING} turnstileSiteKey={null} />);
    expect(screen.getByRole("heading", { name: "Sign in to Brightwell" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Create account" })).toBeNull();
    expect(screen.queryByLabelText("Signup code")).toBeNull();
    expect(screen.getByText("No account yet? Ask your admin for an invite.")).toBeInTheDocument();
    expect(screen.getByText("Forgot your password? Ask your admin for a reset link.")).toBeInTheDocument();
  });

  it("names the workspace's saved company and product", () => {
    render(<AuthForm branding={{ companyName: "Acme Corp", productName: "Acme Brain" }} turnstileSiteKey={null} />);
    expect(screen.getByRole("heading", { name: "Sign in to Acme Corp" })).toBeInTheDocument();
    expect(screen.getByLabelText("Acme Brain")).toHaveTextContent("Acme Brain");
    expect(screen.getByText("Acme Corp")).toBeInTheDocument();
  });

  it("goes back to the page that asked for the sign-in", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
    render(<AuthForm branding={DEFAULT_WORKSPACE_BRANDING} returnTo="/oauth/authorize?client_id=c" turnstileSiteKey={null} />);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b.co" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(fullLoad).toHaveBeenLastCalledWith("/oauth/authorize?client_id=c"));
  });

  it("loads itself again as its own page when it opens inside the app's isolated one, so Turnstile can run", () => {
    fullLoad.mockClear();
    // Where to go after signing in stays in the address.
    const address = "/login?next=%2Fchat%3Fdoc%3Ddoc-1";
    window.history.replaceState(null, "", address);
    render(<AuthForm branding={DEFAULT_WORKSPACE_BRANDING} turnstileSiteKey="key" />);
    expect(fullLoad).not.toHaveBeenCalled();
    vi.stubGlobal("crossOriginIsolated", true);
    render(<AuthForm branding={DEFAULT_WORKSPACE_BRANDING} turnstileSiteKey="key" />);
    expect(fullLoad).toHaveBeenCalledExactlyOnceWith(address);
    window.history.replaceState(null, "", "/");
  });

  it("toggles password visibility", () => {
    render(<AuthForm branding={DEFAULT_WORKSPACE_BRANDING} turnstileSiteKey={null} />);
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
    render(<AuthForm branding={DEFAULT_WORKSPACE_BRANDING} turnstileSiteKey={null} />);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b.co" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Password")).toHaveAccessibleDescription("Wrong email or password."),
    );
    expect(screen.getByLabelText("Password")).toBeInvalid();
  });

  it("asks for what's missing instead of sending an empty sign-in", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<AuthForm branding={DEFAULT_WORKSPACE_BRANDING} turnstileSiteKey={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter your email and password.");
    expect(screen.getByLabelText("Email")).toHaveFocus();
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b.co" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(screen.getByLabelText("Password")).toHaveFocus();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("loads the app as a new document after signing in, so nothing an earlier person left in this tab is reused", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    render(<AuthForm branding={DEFAULT_WORKSPACE_BRANDING} turnstileSiteKey={null} />);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b.co" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(fullLoad).toHaveBeenCalledWith("/"));
  });

  it("announces a failed sign-in to screen readers", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ message: "Wrong email or password." }), { status: 401 })),
    );
    render(<AuthForm branding={DEFAULT_WORKSPACE_BRANDING} turnstileSiteKey={null} />);
    expect(screen.getByRole("alert")).toBeEmptyDOMElement();
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b.co" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Wrong email or password."),
    );
  });

  it("tells a dropped connection from a fault on our side, and puts focus back on the password", async () => {
    const fetchMock = vi.fn<() => Promise<Response>>(async () => { throw new TypeError("net"); });
    vi.stubGlobal("fetch", fetchMock);
    render(<AuthForm branding={DEFAULT_WORKSPACE_BRANDING} turnstileSiteKey={null} />);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b.co" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(OFFLINE_MESSAGE));
    expect(screen.getByLabelText("Password")).toHaveFocus();
    fetchMock.mockResolvedValueOnce(new Response("<html>bad gateway</html>", { status: 502 }));
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(UNAVAILABLE_MESSAGE));
  });

  it("says it's signing in while the request runs", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    render(<AuthForm branding={DEFAULT_WORKSPACE_BRANDING} turnstileSiteKey={null} />);
    expect(screen.getByLabelText("Email")).toHaveFocus();
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b.co" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("button", { name: "Signing in" })).toBeDisabled();
  });

  describe("with Turnstile", () => {
    function stubTurnstile() {
      const api = {
        options: {} as Record<string, unknown>,
        render: vi.fn((_el: HTMLElement, opts: Record<string, unknown>) => {
          api.options = opts;
          return "widget-1";
        }),
        reset: vi.fn(),
        remove: vi.fn(),
      };
      window.turnstile = api;
      return api;
    }

    function signIn() {
      fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b.co" } });
      fireEvent.change(screen.getByLabelText("Password"), { target: { value: "x" } });
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    }

    it("renders an invisible login widget and waits for its token before Sign in works", () => {
      const api = stubTurnstile();
      render(<AuthForm branding={DEFAULT_WORKSPACE_BRANDING} turnstileSiteKey="site-key" />);
      expect(api.options).toMatchObject({ sitekey: "site-key", action: "login", appearance: "interaction-only" });
      expect(screen.getByRole("button", { name: "Sign in" })).toBeDisabled();
      act(() => (api.options.callback as (token: string) => void)("tok"));
      expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
    });

    it("sends the token, then resets the single-use widget after a failed sign-in", async () => {
      const api = stubTurnstile();
      const fetchMock = vi.fn(async () => new Response(JSON.stringify({ message: "Wrong email or password." }), { status: 401 }));
      vi.stubGlobal("fetch", fetchMock);
      render(<AuthForm branding={DEFAULT_WORKSPACE_BRANDING} turnstileSiteKey="site-key" />);
      act(() => (api.options.callback as (token: string) => void)("tok"));
      signIn();
      await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Wrong email or password."));
      const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(JSON.parse(init.body as string)).toEqual({ email: "a@b.co", password: "x", turnstileToken: "tok" });
      expect(api.reset).toHaveBeenCalledWith("widget-1");
      expect(screen.getByRole("button", { name: "Sign in" })).toBeDisabled();
    });

    it("says so when the Turnstile script is blocked", () => {
      render(<AuthForm branding={DEFAULT_WORKSPACE_BRANDING} turnstileSiteKey="site-key" />);
      act(() => scriptProps.onError?.());
      expect(screen.getByRole("alert")).toHaveTextContent(TURNSTILE_FAILED_MESSAGE);
      expect(screen.getByRole("button", { name: "Sign in" })).toBeDisabled();
    });

    it("says so when Cloudflare can't run the check", () => {
      const api = stubTurnstile();
      render(<AuthForm branding={DEFAULT_WORKSPACE_BRANDING} turnstileSiteKey="site-key" />);
      act(() => (api.options["error-callback"] as () => void)());
      expect(screen.getByRole("alert")).toHaveTextContent(TURNSTILE_FAILED_MESSAGE);
    });
  });
});
