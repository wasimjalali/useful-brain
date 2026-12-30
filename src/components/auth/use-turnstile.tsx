"use client";

import Script from "next/script";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import type { SignInAction } from "@/lib/auth/sign-in-guard";
import { fullLoad } from "@/lib/full-load";

type TurnstileApi = {
  render: (container: HTMLElement, options: Record<string, unknown>) => string;
  reset: (widgetId: string) => void;
  remove: (widgetId: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

export const TURNSTILE_FAILED_MESSAGE = "We couldn't check that you're not a bot. Reload the page and try again.";

/**
 * Cloudflare Turnstile for a sign-in form. It stays invisible unless Cloudflare
 * needs the person to click, and its token is single use: call `reset` after
 * every submit that doesn't leave the page. If the widget errors or its script
 * can't load (an ad blocker, a network filter), `failed` turns true so the form
 * can say why it won't submit. With no site key (local dev) there is no widget
 * and `ready` is always true.
 */
export function useTurnstile(siteKey: string | null, action: SignInAction): {
  widget: ReactNode;
  token: string;
  ready: boolean;
  failed: boolean;
  reset: () => void;
} {
  const container = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const [token, setToken] = useState("");
  const [failed, setFailed] = useState(false);

  const render = useCallback(() => {
    if (!siteKey || !container.current || widgetId.current !== null || !window.turnstile) {
      return;
    }
    widgetId.current = window.turnstile.render(container.current, {
      sitekey: siteKey,
      action,
      appearance: "interaction-only",
      size: "flexible",
      theme: "auto",
      callback: (value: string) => {
        setFailed(false);
        setToken(value);
      },
      "expired-callback": () => setToken(""),
      "error-callback": () => {
        setToken("");
        setFailed(true);
      },
    });
  }, [siteKey, action]);

  // A session that ended while someone moved around the app lands here inside the app's page, which is isolated
  // (src/proxy.ts). Turnstile gets a page of its own, loaded without that.
  useEffect(() => {
    if (siteKey && window.crossOriginIsolated) {
      fullLoad(`${window.location.pathname}${window.location.search}`);
    }
  }, [siteKey]);

  useEffect(() => {
    render();
    return () => {
      if (widgetId.current !== null) {
        window.turnstile?.remove(widgetId.current);
        widgetId.current = null;
      }
    };
  }, [render]);

  const reset = useCallback(() => {
    setToken("");
    if (widgetId.current !== null) {
      window.turnstile?.reset(widgetId.current);
    }
  }, []);

  const widget = siteKey ? (
    <>
      <Script onError={() => setFailed(true)} onReady={render} src={SCRIPT_URL} strategy="afterInteractive" />
      <div ref={container} />
    </>
  ) : null;

  return { widget, token, ready: !siteKey || token !== "", failed, reset };
}
