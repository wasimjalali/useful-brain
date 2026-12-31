"use client";

import { useState, type ReactNode } from "react";

import { AuthStage } from "@/components/auth/auth-stage";
import { SettingsGroup, SettingsRow } from "@/components/settings/settings-rows";
import type { ConnectDecision, ConnectRequest } from "@/lib/contracts/connected-apps";
import { fullLoad } from "@/lib/full-load";
import { companyWords, type WorkspaceBranding } from "@/lib/workspace-branding";
import { Button } from "@/ui/button";
import { InlineAlert } from "@/ui/inline-alert";

const FAILED = "Couldn't connect the app. Try again.";
const PROBLEMS: Record<number, string> = {
  400: "This request isn't valid anymore. Go back to the app and connect it again.",
  401: "You're signed out. Reload the page to sign in.",
  403: "This page is for another account. Reload it to see yours.",
  404: "Connecting apps was turned off. Ask your admin.",
};

/** Asks someone to connect an app. Everything the app says about itself is shown as text and called unchecked. */
export function ConnectAppForm({
  branding,
  query,
  request,
}: {
  branding: WorkspaceBranding;
  query: string;
  request: ConnectRequest;
}) {
  const [sending, setSending] = useState<"connect" | "cancel" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function answer(approve: boolean) {
    setSending(approve ? "connect" : "cancel");
    setError(null);
    try {
      const response = await fetch("/api/connected-apps/decision", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query, accountId: request.accountId, approve }),
      });
      if (response.ok) {
        fullLoad(((await response.json()) as ConnectDecision).redirectTo);
        return;
      }
      setError(PROBLEMS[response.status] ?? FAILED);
    } catch (failure) {
      console.error("connect_app_failed", failure);
      setError(FAILED);
    }
    setSending(null);
  }

  return (
    <AuthStage branding={branding}>
      <div className="flex flex-col gap-1.5">
        <h1 className="text-2xl font-semibold leading-8 tracking-[-0.02em] text-foreground">Connect this app?</h1>
        <p className="text-[15px] leading-6 text-foreground-3">
          It asks to read {companyWords(branding)}&apos;s documents as you.
        </p>
      </div>
      <SettingsGroup>
        <Fact title="App" value={request.name}>
          {request.publisher ? `Published by ${request.publisher}` : "The app chose this name. We can't check it."}
        </Fact>
        <Fact title="Sends you back to" value={request.redirectHost}>
          {request.local ? "An app on this computer. Connect only if you just started it." : null}
        </Fact>
        <Fact title="Your account" value={request.account} />
      </SettingsGroup>
      <ul className="flex list-disc flex-col gap-1.5 pl-4 text-[13px] leading-5 text-foreground-3 marker:text-muted-foreground">
        <li>It can search and read the documents you can read. It can&apos;t change anything or see your chats.</li>
        <li className="font-medium text-foreground">The text of documents it opens goes to the company that makes the app.</li>
        <li>You can disconnect it at any time in Settings, under Your apps.</li>
      </ul>
      <div className="flex flex-col gap-3">
        {error ? <InlineAlert>{error}</InlineAlert> : null}
        <div className="flex gap-2">
          <Button disabled={sending !== null} onClick={() => void answer(true)} size={36} variant="primary">
            {sending === "connect" ? "Connecting" : "Connect app"}
          </Button>
          <Button disabled={sending !== null} onClick={() => void answer(false)} size={36} variant="secondary">
            Cancel
          </Button>
        </div>
      </div>
    </AuthStage>
  );
}

/** The value sits under its label, in full: a long host must never be cut to look like another. */
function Fact({ title, value, children }: { title: string; value: string; children?: ReactNode }) {
  return (
    <SettingsRow
      description={
        <span className="flex flex-col gap-0.5">
          <span className="text-[13px] leading-5 font-medium text-foreground">{value}</span>
          {children ? <span>{children}</span> : null}
        </span>
      }
      title={<span className="text-xs leading-4 font-normal text-muted-foreground">{title}</span>}
      wrap
    />
  );
}
