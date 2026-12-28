"use client";

import { useEffect, useRef, useState } from "react";

import { ConfirmDialog } from "@/components/admin/sources/confirm-dialog";
import { ConnectorLogo } from "@/components/connector-logo";
import { NextButton, StateTag, StatusLine, SummaryLine } from "@/components/settings/connector-parts";
import type { ConnectorSummary, NextStep } from "@/components/settings/connector-summary";
import { DriveConnector, resumeDriveFolder, syncDriveFolders, useDrive } from "@/components/settings/drive-connector";
import { driveOverview } from "@/components/settings/drive-status";
import { GithubConnector, syncGithub, useGithub } from "@/components/settings/github-connector";
import { githubSummary } from "@/components/settings/github-status";
import { SettingsGroup, SettingsRow } from "@/components/settings/settings-rows";
import type { ConnectorProblem } from "@/components/settings/use-connector";
import type { SettingsConnector } from "@/lib/contracts/settings-view";
import { Button } from "@/ui/button";
import { InlineAlert } from "@/ui/inline-alert";
import type { StatusTone } from "@/ui/status";

const CONNECTOR_STATUS: Record<
  SettingsConnector["status"],
  { label: string; tone: StatusTone }
> = {
  active: { label: "Active", tone: "success" },
  connected: { label: "Connected", tone: "success" },
  needs_token: { label: "Needs a new token", tone: "warning" },
  not_connected: { label: "Not connected", tone: "faint" },
  revoked: { label: "Revoked", tone: "danger" },
};

// What revoking really does: approvals and resumes through a revoked connector are refused in the same transaction
// as the ticket write (`CONNECTOR_ACTIVE`). The agent still proposes tickets; approving one turns it down.
const REVOKE_BODY =
  "Useful Brain stops creating tickets. Approving a ticket, new or already waiting, turns it down instead. Tickets already created stay. Restoring it later doesn't bring back tickets turned down meanwhile.";
const REVOKED_NOTE = "Support desk is revoked. Approving a ticket turns it down until you restore it.";

/** The connectors with a panel of their own. */
const PANELS = ["github", "google-drive"] as const;
export type PanelId = (typeof PANELS)[number];

/** What a connector with a panel shows in its row, from its own live state. */
export type ConnectorRow = {
  /** Null while nothing is connected. */
  connection: {
    /** What's connected: the repository's name, the folder's or how many folders there are. */
    subject: string;
    summary: ConnectorSummary;
    /** Added to the line, such as how many folders are paused. */
    extra?: string | null;
    now: number;
  } | null;
  busy: boolean;
  onNext: (next: Exclude<NextStep, "sources" | "syncing" | null>) => void;
};

/**
 * The connectors, one row each. GitHub and Google Drive say where they stand and have their next step right there;
 * Manage opens the rest. Until their own state is read, or in the demo, a row shows the status `/config` gave it.
 * Support desk, once connected, can be revoked (after a confirm) and restored.
 */
export function ConnectorList({
  connectors,
  rows,
  problem,
  onRetry,
  returnTo,
  onOpen,
  onSetSupportDesk,
}: {
  connectors: SettingsConnector[];
  /** The live rows read so far. */
  rows: Partial<Record<PanelId, ConnectorRow>>;
  /** What went wrong last on a live row. */
  problem?: ConnectorProblem | null;
  onRetry?: () => void;
  /** The connector whose panel just closed: its button takes focus back. */
  returnTo: PanelId | null;
  onOpen: (id: PanelId) => void;
  onSetSupportDesk?: (status: "active" | "revoked") => Promise<string | null>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const deskRevoked = connectors.some((connector) => connector.id === "support-desk" && connector.status === "revoked");
  const deskButton = useRef<HTMLButtonElement>(null);
  const refocusDesk = useRef(false);

  const openers = useRef(new Map<PanelId, HTMLButtonElement>());
  useEffect(() => {
    if (returnTo) openers.current.get(returnTo)?.focus();
  }, [returnTo]);

  // A next step that starts something is disabled meanwhile, which drops keyboard focus: the row's Manage takes it.
  const ran = useRef<PanelId | null>(null);
  useEffect(() => {
    const id = ran.current;
    if (!id || rows[id]?.busy) return;
    ran.current = null;
    if (document.activeElement === document.body) openers.current.get(id)?.focus();
  });

  // The button is disabled while a change runs, which drops keyboard focus; it gets it back once the change ends.
  useEffect(() => {
    if (!busy && refocusDesk.current) {
      refocusDesk.current = false;
      deskButton.current?.focus();
    }
  }, [busy]);

  async function setDesk(status: "active" | "revoked") {
    if (!onSetSupportDesk || busy) return;
    refocusDesk.current = true;
    setBusy(true);
    setError(null);
    try {
      setError(await onSetSupportDesk(status));
    } catch (rejected) {
      console.error("support_desk_change_rejected", rejected);
      setError("Couldn't change Support desk. Try again.");
    } finally {
      setBusy(false);
      // Closed either way: a failure's message shows under the list, which the confirm would cover.
      setConfirming(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <SettingsGroup footer={deskRevoked ? REVOKED_NOTE : undefined}>
        {connectors.map((connector) => {
          const panel = connector.connectable ? PANELS.find((id) => id === connector.id) : undefined;
          const row = panel && rows[panel];
          const connection = row?.connection;
          const connected = row ? connection !== null : connector.status !== "not_connected";
          const status = CONNECTOR_STATUS[connector.status];
          const desk =
            connector.id === "support-desk" && onSetSupportDesk && (connector.status === "connected" || connector.status === "revoked")
              ? connector.status
              : null;
          return (
            <SettingsRow
              description={
                connection ? (
                  <ConnectionState extra={connection.extra} now={connection.now} summary={connection.summary} />
                ) : panel && connected ? (
                  // Its own state is still being read.
                  <StatusLine tone={status.tone}>{status.label}</StatusLine>
                ) : (
                  connector.description
                )
              }
              key={connector.id}
              media={<ConnectorLogo id={connector.id} />}
              title={connection ? <ConnectionTitle name={connector.name} subject={connection.subject} /> : connector.name}
              wrap
            >
              {panel ? null : <StateTag tone={status.tone}>{status.label}</StateTag>}
              {panel && row && connection ? (
                <NextButton
                  busy={row.busy}
                  next={connection.summary.next}
                  onNext={(next) => {
                    ran.current = panel;
                    row.onNext(next);
                  }}
                  subject={connector.name}
                />
              ) : null}
              {panel ? (
                <Button
                  aria-label={`${connected ? "Manage" : "Connect"} ${connector.name}`}
                  onClick={() => onOpen(panel)}
                  ref={(node) => {
                    if (node) openers.current.set(panel, node);
                    else openers.current.delete(panel);
                  }}
                  size={32}
                  variant={connected ? "ghost" : "secondary"}
                >
                  {connected ? "Manage" : "Connect"}
                </Button>
              ) : null}
              {/* One button that changes its label, so after a change focus returns to it rather than the page. */}
              {desk ? (
                <Button
                  disabled={busy}
                  onClick={desk === "connected" ? () => setConfirming(true) : () => void setDesk("active")}
                  ref={deskButton}
                  size={32}
                  variant="secondary"
                >
                  {desk === "connected" ? "Revoke" : busy ? "Restoring" : "Restore"}
                </Button>
              ) : null}
            </SettingsRow>
          );
        })}
      </SettingsGroup>
      {problem ? (
        <InlineAlert action={problem.retry && onRetry ? { label: "Retry", onClick: onRetry } : undefined}>{problem.message}</InlineAlert>
      ) : null}
      {error ? <InlineAlert>{error}</InlineAlert> : null}
      {confirming ? (
        <ConfirmDialog
          body={REVOKE_BODY}
          busy={busy}
          confirmLabel="Revoke Support desk"
          onCancel={() => setConfirming(false)}
          onConfirm={() => void setDesk("revoked")}
          title="Revoke Support desk?"
        />
      ) : null}
    </div>
  );
}

function ConnectionTitle({ name, subject }: { name: string; subject: string }) {
  // One inline run, so a long name wraps as text instead of squeezing the connector's.
  return (
    <span>
      {name} <span className="font-normal text-muted-foreground">{subject}</span>
    </span>
  );
}

/** The one line, and under it why, when something needs an admin. */
function ConnectionState({ summary, now, extra }: { summary: ConnectorSummary; now: number; extra?: string | null }) {
  const { moving, detail } = summary;
  return (
    <span className="flex flex-col gap-0.5">
      <SummaryLine extra={extra} now={now} summary={summary} />
      {detail && !moving ? <span className="line-clamp-3">{detail}</span> : null}
    </span>
  );
}

/** Settings, Connectors: the list, or the one connector being managed. Both read the same live state. */
export function ConnectorsSection({
  connectors,
  panel,
  onPanel,
  onSetSupportDesk,
}: {
  connectors: SettingsConnector[];
  panel: PanelId | null;
  onPanel: (panel: PanelId | null) => void;
  onSetSupportDesk?: (status: "active" | "revoked") => Promise<string | null>;
}) {
  const wired = (id: PanelId) => connectors.some((connector) => connector.id === id && connector.connectable === true);
  const github = useGithub(wired("github"));
  const drive = useDrive(wired("google-drive"));
  const [closed, setClosed] = useState<PanelId | null>(null);

  function open(id: PanelId) {
    github.clear();
    drive.clear();
    // What's known shows at once; anything that changed since shows when this answers.
    (id === "github" ? github : drive).refresh();
    onPanel(id);
  }

  function close() {
    github.clear();
    drive.clear();
    setClosed(panel);
    onPanel(null);
  }

  if (panel === "github") return <GithubConnector live={github} onBack={close} />;
  if (panel === "google-drive") return <DriveConnector live={drive} onBack={close} />;

  const connector = github.data?.connector;
  const overview = drive.data ? driveOverview(drive.data.folders) : null;
  const rows: Partial<Record<PanelId, ConnectorRow>> = {
    ...(github.data
      ? {
          github: {
            connection:
              connector && connector.status !== "revoked"
                ? { subject: connector.repository.split("/")[1]!, summary: githubSummary(connector), now: github.at }
                : null,
            busy: github.busy,
            onNext: (next) => (next === "sync" ? void syncGithub(github) : open("github")),
          } satisfies ConnectorRow,
        }
      : {}),
    ...(drive.data
      ? {
          "google-drive": {
            connection: overview && { subject: overview.subject, summary: overview.summary, extra: overview.extra, now: drive.at },
            busy: drive.busy,
            onNext: (next) => {
              if (next === "sync") void syncDriveFolders(drive, overview?.ids ?? []);
              else if (next === "resume" && overview) void resumeDriveFolder(drive, overview.ids[0]!);
              else open("google-drive");
            },
          } satisfies ConnectorRow,
        }
      : {}),
  };
  const failed = [github, drive].filter((live) => live.problem);
  return (
    <ConnectorList
      connectors={connectors}
      onOpen={open}
      onRetry={() => failed.forEach((live) => live.refresh())}
      onSetSupportDesk={onSetSupportDesk}
      problem={failed[0]?.problem}
      returnTo={closed}
      rows={rows}
    />
  );
}
