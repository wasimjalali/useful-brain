"use client";

import { useEffect, useRef, useState, type Ref } from "react";

import { disconnectAppAction, loadConnectedAppsAction } from "@/app/settings-actions";
import { ProblemAlert } from "@/components/auth/problem-alert";
import { problemText } from "@/components/auth/sign-in-again";
import { AppLogo, LinkLogo } from "@/components/connector-logo";
import { CheckIcon, CopyIcon } from "@/components/icons";
import { StepLink } from "@/components/settings/connector-parts";
import { SettingsGroup, SettingsRow } from "@/components/settings/settings-rows";
import type { ConnectedAppsResponse } from "@/lib/contracts/connected-apps";
import { timeAgo } from "@/lib/format";
import { Button } from "@/ui/button";

const LOAD_FAILED = "Couldn't load your connected apps. Try again.";

type State =
  | { status: "loading" }
  | { status: "ready"; access: ConnectedAppsResponse["access"]; now: number }
  | { status: "error"; message: string };

/** What was read, and when: "Used 2 hours ago" counts from the read. */
const read = ({ access }: ConnectedAppsResponse): State => ({ status: "ready", access, now: Date.now() });

/**
 * Account settings: the link that lets Claude or ChatGPT read documents as this person, and the apps they connected.
 * Nothing shows while an admin has it off, or before it's known to be on.
 */
export function ConnectedApps({
  onDisconnected,
  ref,
}: {
  onDisconnected?: () => void;
  /** The section, once it's read. */
  ref?: Ref<HTMLDivElement>;
}) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [ending, setEnding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const copyButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let cancelled = false;
    void loadConnectedAppsAction().then(
      (result) => {
        if (cancelled) return;
        if (result.ok) setState(read(result.data));
        else setState({ status: "error", message: problemText(result.error) });
      },
      (rejected: unknown) => {
        console.error("connected_apps_load_rejected", rejected);
        if (!cancelled) setState({ status: "error", message: LOAD_FAILED });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  if (state.status === "loading") return null;
  if (state.status === "error") {
    return <ProblemAlert action={{ label: "Retry", onClick: () => setAttempt((value) => value + 1) }}>{state.message}</ProblemAlert>;
  }
  const { access, now } = state;
  if (!access) return null;

  async function disconnect(id: string) {
    setEnding(id);
    setError(null);
    try {
      const result = await disconnectAppAction(id);
      if (result.ok) {
        setState(read(result.data));
        onDisconnected?.();
        // Its row is gone, and the button that had focus with it.
        copyButton.current?.focus();
      } else {
        setError(problemText(result.error));
      }
    } catch (rejected) {
      console.error("connected_app_disconnect_rejected", rejected);
      setError("Couldn't disconnect the app. Try again.");
    } finally {
      setEnding(null);
    }
  }

  return (
    <div className="flex flex-col gap-6" ref={ref}>
      <ConnectedAppsView access={access} copyRef={copyButton} ending={ending} now={now} onDisconnect={(id) => void disconnect(id)} />
      {error ? <ProblemAlert>{error}</ProblemAlert> : null}
    </div>
  );
}

/** The section once it's read, apart from the loading so the design check can draw it. */
export function ConnectedAppsView({
  access,
  now,
  ending = null,
  copyRef,
  onDisconnect,
}: {
  access: NonNullable<ConnectedAppsResponse["access"]>;
  now: number;
  ending?: string | null;
  copyRef?: React.Ref<HTMLButtonElement>;
  onDisconnect: (id: string) => void;
}) {
  return (
    <>
      <SettingsGroup
        footer="They read only what you can read. The text of documents they open goes to that app's company."
        label="Claude and ChatGPT"
      >
        <CopyRow buttonRef={copyRef} url={access.url} />
        <SettingsRow description="Add a custom connector and paste the link. On a team plan, an owner adds it first." media={<AppLogo host="claude.ai" />} title="Claude" stack wrap>
          <StepLink href="https://claude.ai/customize/connectors">Open Claude</StepLink>
        </SettingsRow>
        <SettingsRow description="Add a custom MCP server and paste the link." media={<AppLogo host="chatgpt.com" />} title="ChatGPT" stack wrap>
          <StepLink href="https://chatgpt.com/plugins">Open ChatGPT</StepLink>
        </SettingsRow>
      </SettingsGroup>
      {access.apps.length > 0 ? (
        <SettingsGroup label="Your connected apps">
          {access.apps.map((app) => (
            <SettingsRow description={`${app.host} · Used ${timeAgo(app.lastUsedAt, now)}`} key={app.id} media={<AppLogo host={app.host} />} title={app.name} stack wrap>
              <Button
                aria-label={`Disconnect ${app.name}`}
                disabled={ending !== null}
                onClick={() => onDisconnect(app.id)}
                size={32}
              >
                {ending === app.id ? "Disconnecting" : "Disconnect"}
              </Button>
            </SettingsRow>
          ))}
        </SettingsGroup>
      ) : null}
    </>
  );
}

/** Copy says it worked only once the link reached the clipboard. */
function CopyRow({ url, buttonRef }: { url: string; buttonRef?: React.Ref<HTMLButtonElement> }) {
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (copy !== "copied") return;
    const timer = setTimeout(() => setCopy("idle"), 2000);
    return () => clearTimeout(timer);
  }, [copy]);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setCopy("copied");
    } catch (error) {
      console.error("connected_apps_link_copy_failed", error);
      setCopy("failed");
    }
  }

  return (
    <SettingsRow
      description={
        <>
          {url}
          {copy === "failed" ? <span className="block text-foreground">Couldn&apos;t copy the link. Select it and copy it yourself.</span> : null}
        </>
      }
      media={<LinkLogo />}
      stack
      title="Link"
      wrap
    >
      <Button
        aria-label={copy === "copied" ? "Copied" : "Copy link"}
        icon={copy === "copied" ? <CheckIcon className="size-4" /> : <CopyIcon className="size-4" />}
        onClick={() => void copyLink()}
        ref={buttonRef}
        size={32}
      >
        {copy === "copied" ? "Copied" : "Copy"}
      </Button>
      <span className="sr-only" role="status">
        {copy === "copied" ? "Copied" : copy === "failed" ? "Couldn't copy the link" : ""}
      </span>
    </SettingsRow>
  );
}
