"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { ProblemAlert } from "@/components/auth/problem-alert";
import { AppLogo, AppMark } from "@/components/connector-logo";
import { CheckIcon, CopyIcon } from "@/components/icons";
import { ConnectorHeader, Step, StepLink, Steps, usePanelFocus } from "@/components/settings/connector-parts";
import type { OwnSettings } from "@/components/settings/own-settings";
import { Controls, PendingPicture, Picture, Row, Rows, RowsPending } from "@/components/settings/section-parts";
import { CompanyName } from "@/components/shell/workspace-branding";
import { UsefulBrainMark } from "@/components/useful-brain-logo";
import type { ConnectedApp } from "@/lib/contracts/connected-apps";
import { timeAgo } from "@/lib/format";
import { Button } from "@/ui/button";

type Way = { host: string; name: string; step: string; how: string; link: ReactNode };

/** The two most people use, by the host each sends them back to. */
const WAYS: Way[] = [
  {
    host: "claude.ai",
    name: "Claude",
    step: "Add it in Claude",
    how: "Add a custom connector and paste the link. On a team plan, an owner adds it first.",
    link: <StepLink href="https://claude.ai/customize/connectors">Open Claude</StepLink>,
  },
  {
    host: "chatgpt.com",
    name: "ChatGPT",
    step: "Add it in ChatGPT",
    how: "Add a custom MCP server and paste the link.",
    link: <StepLink href="https://chatgpt.com/plugins">Open ChatGPT</StepLink>,
  },
];
const ANOTHER: Way = {
  host: "",
  name: "another app",
  step: "Add it in the app",
  how: "It has to work with remote MCP servers. Add one there and paste the link.",
  link: null,
};

/** One exchange as it goes in the app, over the apps this person can ask from. Grey where nobody can ask that way now. */
export function AppsSection({
  own,
  notSetUp = false,
  onRead,
  onDisconnect,
  onTurnOn,
}: {
  own: OwnSettings;
  /** Known not to run on this install, so nobody can turn it on. */
  notSetUp?: boolean;
  /** Reads their apps again. What's on screen stays until the answer. */
  onRead: () => void;
  onDisconnect: (id: string) => Promise<string | null>;
  /** Admins only, where it can run: goes to the switch that turns it on for everyone. */
  onTurnOn?: () => void;
}) {
  const [connecting, setConnecting] = useState<Way | null>(null);
  const [ending, setEnding] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { root, focusNext, keepFocus } = usePanelFocus(ending !== null, null);

  if (own.status === "loading") {
    return (
      <>
        <PendingPicture />
        <Controls>
          <RowsPending rows={2} />
        </Controls>
      </>
    );
  }
  const access = own.status === "ready" ? own.access : null;

  if (access && connecting) {
    return (
      <ConnectApp
        onBack={() => {
          focusNext(connecting.name);
          setConnecting(null);
          // Connected meanwhile, in the app's own tab.
          onRead();
        }}
        url={access.url}
        way={connecting}
      />
    );
  }

  async function disconnect({ id, host }: ConnectedApp) {
    keepFocus();
    setEnding(id);
    const failed = await onDisconnect(id);
    // Its button goes with it, and for these two Connect takes its place.
    if (failed === null) focusNext(WAYS.find((way) => way.host === host)?.name ?? ANOTHER.name);
    setProblem(failed);
    setEnding(null);
  }

  const connected = (app: ConnectedApp, now: number) => (
    <Row
      key={app.id}
      note={
        <>
          <span className="text-success">Connected</span>
          {/* The name is the app's own word for itself, so one from elsewhere says where it is. */}
          {WAYS.some(({ host }) => host === app.host) ? "" : `, ${app.host}`}, used {timeAgo(app.lastUsedAt, now)}
        </>
      }
      tile={<AppLogo host={app.host} />}
      title={app.name}
    >
      <Button aria-label={`Disconnect ${app.name}`} disabled={ending !== null} onClick={() => void disconnect(app)} size={32} touch>
        {ending === app.id ? "Disconnecting" : "Disconnect"}
      </Button>
    </Row>
  );

  return (
    <section ref={root}>
      <Picture decorative>
        <div className="ub-set-card ub-set-exchange ub-set-fades" data-off={own.status === "ready" && !access}>
          <p className="ub-set-exchange-by">
            <AppMark id="claude" />
            Claude
          </p>
          <p className="ub-set-question">What can I spend on a hotel?</p>
          <p className="ub-set-exchange-by">
            <UsefulBrainMark />
            <span className="min-w-0 truncate">
              Searched <CompanyName />
            </span>
          </p>
          <p>The answer, from the documents you can read.</p>
        </div>
      </Picture>
      <Controls>
        {own.status === "error" ? <ProblemAlert action={{ label: "Retry", onClick: onRead }}>{own.message}</ProblemAlert> : null}
        {own.status === "ready" && access ? (
          <>
            <Rows>
              {WAYS.flatMap((way) => {
                const apps = access.apps.filter(({ host }) => host === way.host);
                if (apps.length > 0) return apps.map((app) => connected(app, own.now));
                return (
                  <Row key={way.name} note={`Ask your documents from ${way.name}`} tile={<AppLogo host={way.host} />} title={way.name}>
                    <Button aria-label={`Connect ${way.name}`} data-focus-key={way.name} onClick={() => setConnecting(way)} size={32} touch variant="primary">
                      Connect
                    </Button>
                  </Row>
                );
              })}
              {access.apps.filter(({ host }) => !WAYS.some((way) => way.host === host)).map((app) => connected(app, own.now))}
            </Rows>
            <div className="-ml-3">
              <Button data-focus-key={ANOTHER.name} onClick={() => setConnecting(ANOTHER)} size={32} touch variant="ghost">
                Connect another app
              </Button>
            </div>
          </>
        ) : null}
        {own.status === "ready" && !access ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="min-w-48 flex-1 text-muted-foreground">
              {notSetUp
                ? "Claude and ChatGPT aren't set up here."
                : `Claude and ChatGPT are off here.${onTurnOn ? "" : " An admin can turn them on where they're set up."}`}
            </p>
            {onTurnOn ? (
              <Button onClick={onTurnOn} size={32} touch>
                Open Features
              </Button>
            ) : null}
          </div>
        ) : null}
        {problem ? <ProblemAlert>{problem}</ProblemAlert> : null}
      </Controls>
    </section>
  );
}

/** Where the link goes, and what connecting means for the documents they open. */
export function ConnectApp({ way, url, onBack }: { way: Way; url: string; onBack: () => void }) {
  const { root, heading } = usePanelFocus(false);
  return (
    <section className="ub-set-setup" ref={root}>
      <ConnectorHeader backLabel="Your apps" headingRef={heading} logo={<AppLogo host={way.host} />} onBack={onBack} title={`Connect ${way.name}`} />
      <Steps>
        <Step n={1} title="Copy your link">
          <CopyLink url={url} />
        </Step>
        <Step aside={way.link} n={2} title={way.step}>
          <p className="text-[13px] leading-5 text-foreground-3">{way.how}</p>
        </Step>
      </Steps>
      <p className="text-xs leading-4 text-muted-foreground">
        It reads only what you can read. The text of documents it opens goes to that app&apos;s company.
      </p>
    </section>
  );
}

/** Copy says it worked only once the link reached the clipboard. */
function CopyLink({ url }: { url: string }) {
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copyLink() {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(url);
      setCopy("copied");
      timer.current = setTimeout(() => setCopy("idle"), 2000);
    } catch (error) {
      console.error("connected_apps_link_copy_failed", error);
      setCopy("failed");
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <span className="min-w-32 flex-1 text-[13px] leading-5 wrap-anywhere">{url}</span>
      <Button
        aria-label={copy === "copied" ? "Copied" : "Copy link"}
        icon={copy === "copied" ? <CheckIcon className="size-4" /> : <CopyIcon className="size-4" />}
        onClick={() => void copyLink()}
        size={32}
        touch
      >
        {copy === "copied" ? "Copied" : "Copy"}
      </Button>
      <span className="basis-full text-xs leading-4 empty:hidden" role="status">
        {copy === "failed" ? "Couldn't copy the link. Select it and copy it yourself." : ""}
      </span>
      <span className="sr-only" role="status">
        {copy === "copied" ? "Copied" : ""}
      </span>
    </div>
  );
}
