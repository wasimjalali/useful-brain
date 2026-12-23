"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

import {
  connectGithubAction,
  disconnectGithubAction,
  editGithubAction,
  loadGithubConnectorAction,
  replaceGithubTokenAction,
  syncGithubAction,
} from "@/app/settings-actions";
import { ExternalLinkIcon } from "@/components/icons";
import { ConfirmDialog } from "@/components/admin/sources/confirm-dialog";
import { syncFailureMessage } from "@/components/admin/sources/sources-mappers";
import { ConnectorHeader, ConnectorLoading, StatusCard, Step, Steps } from "@/components/settings/connector-parts";
import { chosenReaders, READERS_TITLE, ReadersPicker, type ReadersChoice } from "@/components/settings/readers-picker";
import { SettingsGroup, SettingsRow } from "@/components/settings/settings-rows";
import { groupsFor } from "@/lib/contracts/admin-manage-view";
import type { GithubConnectorMutation, GithubConnectorStatus } from "@/lib/contracts/github-connector";
import type { SettingsConnector } from "@/lib/contracts/settings-view";
import type { UploadReaders } from "@/lib/contracts/sources";
import type { ActionResult } from "@/lib/rag/app-errors";
import { Button } from "@/ui/button";
import { Field } from "@/ui/field";
import { InlineAlert } from "@/ui/inline-alert";
import type { StatusTone } from "@/ui/status";

type Mode = "status" | "connect" | "edit" | "token";

const STATUS: Record<GithubConnectorStatus["status"], { label: string; tone: StatusTone }> = {
  connected: { label: "Connected", tone: "success" },
  needs_token: { label: "Needs a new token", tone: "warning" },
  revoked: { label: "Disconnected", tone: "faint" },
};

const SYNC_STATUS: Record<string, string> = {
  queued: "Queued",
  running: "Running",
  succeeded: "Synced",
  no_changes: "No changes",
  failed: "Failed",
};

const STALE = "Someone changed this connector first. Check it and try again.";
const SYNC_STARTED = "Sync started. Changed files show up in Sources as a draft to review.";

/** What the Connectors list shows for this connector. */
export function connectorStatus(connector: GithubConnectorStatus | null): SettingsConnector["status"] {
  return connector?.status === "connected" || connector?.status === "needs_token" ? connector.status : "not_connected";
}

function readersLabel(connector: GithubConnectorStatus): string {
  const { groups } = groupsFor(connector.readers);
  return connector.readers.kind === "everyone" ? "Everyone" : groups.join(", ");
}

function lastSyncLabel(sync: GithubConnectorStatus["lastSync"]): string {
  if (!sync) {
    return "Never";
  }
  const status = SYNC_STATUS[sync.status] ?? sync.status;
  if (!sync.finishedAt) {
    return status;
  }
  return `${status}, ${new Date(sync.finishedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`;
}

/** Why the last sync failed, in the words Sources' sync history uses. A code with no copy shows as itself. */
function lastSyncReason(sync: GithubConnectorStatus["lastSync"]): string | undefined {
  return sync?.errorCode ? (syncFailureMessage(sync.errorCode) ?? sync.errorCode) : undefined;
}

/**
 * GitHub's own page for a new token, filled in as this connector needs it: read-only contents, and the repository's
 * owner once it's typed. The admin still picks the one repository there.
 */
function newTokenUrl(repository: string): string {
  const url = new URL("https://github.com/settings/personal-access-tokens/new");
  url.searchParams.set("name", "Useful Brain sync");
  url.searchParams.set("contents", "read");
  const [owner, name] = repository.trim().split("/");
  if (owner && name) {
    url.searchParams.set("target_name", owner);
  }
  return url.href;
}

function syncing(connector: GithubConnectorStatus): boolean {
  return connector.lastSync?.status === "queued" || connector.lastSync?.status === "running";
}

/**
 * Settings, Connectors, GitHub: the status of the one GitHub repository,
 * Sync now and the forms to connect, edit, replace the token and disconnect. The token
 * field is never prefilled and the status never shows the token.
 */
export function GithubConnector({
  onBack,
  onStatus,
}: {
  onBack: () => void;
  onStatus: (status: SettingsConnector["status"]) => void;
}) {
  const [connector, setConnector] = useState<GithubConnectorStatus | null | undefined>(undefined);
  const [mode, setMode] = useState<Mode>("status");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  // Kept until a sync is accepted, so a retry after a lost answer replays the same request.
  const syncKey = useRef<string | null>(null);

  useEffect(() => {
    let live = true;
    void loadGithubConnectorAction().then((result) => {
      if (!live) return;
      if (result.ok) {
        setConnector(result.data.connector);
        setMode(result.data.connector ? "status" : "connect");
      } else {
        setError(result.error.message);
      }
    });
    return () => {
      live = false;
    };
  }, []);

  async function run(work: () => Promise<ActionResult<GithubConnectorMutation>>): Promise<boolean> {
    setBusy(true);
    setError(null);
    setNotice(null);
    const result = await work();
    setBusy(false);
    if (!result.ok) {
      setError(result.error.message);
      return false;
    }
    setConnector(result.data.connector);
    onStatus(connectorStatus(result.data.connector));
    setMode("status");
    if (result.data.outcome === "stale") {
      setNotice(STALE);
    }
    return true;
  }

  async function syncNow() {
    syncKey.current ??= crypto.randomUUID();
    const idempotencyKey = syncKey.current;
    if (await run(() => syncGithubAction({ idempotencyKey }))) {
      syncKey.current = null;
      setNotice(SYNC_STARTED);
    }
  }

  async function disconnect() {
    await run(disconnectGithubAction);
    // Closed either way: a failure's message shows on the panel, which the confirm would cover.
    setConfirming(false);
  }

  return (
    <section className="flex flex-col gap-4">
      <ConnectorHeader backLabel="Connectors" id="github" onBack={onBack} title="GitHub" />
      {error ? <InlineAlert>{error}</InlineAlert> : null}
      {notice ? (
        <p className="text-xs leading-4 text-muted-foreground" role="status">
          {notice}
        </p>
      ) : null}
      {connector === undefined && !error ? <ConnectorLoading /> : null}
      {connector && mode === "status" ? (
        <>
          {connector.status === "needs_token" ? (
            <InlineAlert action={{ label: "Replace token", onClick: () => setMode("token") }}>
              GitHub rejected the token. Replace it to sync again.
            </InlineAlert>
          ) : null}
          <StatusCard
            actions={
              connector.status === "revoked" ? (
                <Button onClick={() => setMode("connect")} variant="primary">
                  Connect again
                </Button>
              ) : (
                <>
                  {connector.status === "connected" ? (
                    <Button disabled={busy || syncing(connector)} onClick={() => void syncNow()} variant="primary">
                      {syncing(connector) ? "Syncing" : "Sync now"}
                    </Button>
                  ) : null}
                  <Button onClick={() => setMode("edit")}>Edit</Button>
                </>
              )
            }
            label={STATUS[connector.status].label}
            tone={STATUS[connector.status].tone}
          />
          <SettingsGroup>
            <SettingsRow title="Repository">{connector.repository}</SettingsRow>
            <SettingsRow title="Branch">{connector.branch}</SettingsRow>
            <SettingsRow title="Path prefix">{connector.pathPrefix || "Whole repository"}</SettingsRow>
            <SettingsRow title="Readers">{readersLabel(connector)}</SettingsRow>
            <SettingsRow description={lastSyncReason(connector.lastSync)} title="Last sync" wrap>
              {lastSyncLabel(connector.lastSync)}
            </SettingsRow>
            <SettingsRow title="Token">
              {connector.hasToken ? "Stored" : "None"}
              {connector.status === "revoked" ? null : (
                <Button onClick={() => setMode("token")} size={32}>
                  Replace token
                </Button>
              )}
            </SettingsRow>
            {connector.status === "revoked" ? null : (
              <SettingsRow description="Stops syncing and removes the token." title="Disconnect" wrap>
                <Button onClick={() => setConfirming(true)} size={32}>
                  Disconnect
                </Button>
              </SettingsRow>
            )}
          </SettingsGroup>
        </>
      ) : null}
      {connector !== undefined && (mode === "connect" || mode === "edit") ? (
        <TargetForm
          busy={busy}
          connector={connector}
          mode={mode}
          onCancel={connector ? () => setMode("status") : onBack}
          onSubmit={(target, token) =>
            run(() =>
              mode === "edit" && connector
                ? editGithubAction({ ...target, revision: connector.revision })
                : connectGithubAction({ ...target, token, revision: connector?.revision ?? null }),
            )
          }
        />
      ) : null}
      {connector && mode === "token" ? (
        <TokenForm
          busy={busy}
          onCancel={() => setMode("status")}
          repository={connector.repository}
          onSubmit={(token) => run(() => replaceGithubTokenAction({ token, revision: connector.revision }))}
        />
      ) : null}
      {confirming ? (
        <ConfirmDialog
          body="Useful Brain removes the token and stops syncing. The token keeps working until you delete it on GitHub. Files already promoted stay until you remove them in a draft."
          busy={busy}
          confirmLabel="Disconnect"
          onCancel={() => setConfirming(false)}
          onConfirm={() => void disconnect()}
          title="Disconnect GitHub?"
        />
      ) : null}
    </section>
  );
}

function TokenField({
  repository,
  value,
  onChange,
}: {
  repository: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-2.5">
      <a
        className="ub-ring inline-flex w-max items-center gap-1.5 rounded-sm text-[13px] leading-5 font-medium underline decoration-border underline-offset-4 hover:decoration-foreground"
        href={newTokenUrl(repository)}
        rel="noopener noreferrer"
        target="_blank"
      >
        Create a token on GitHub
        <ExternalLinkIcon className="size-3.5" />
      </a>
      <p className="text-xs leading-4 text-muted-foreground">
        Read-only access to contents is already set. Pick this one repository and nothing else.
      </p>
      <Field
        autoComplete="off"
        label="Fine-grained token"
        onChange={(event) => onChange(event.target.value)}
        placeholder="github_pat_"
        required
        spellCheck={false}
        type="password"
        value={value}
      />
    </div>
  );
}

function FormActions({ busy, label, onCancel }: { busy: boolean; label: string; onCancel: () => void }) {
  return (
    <div className="flex justify-end gap-2">
      <Button onClick={onCancel}>Cancel</Button>
      <Button disabled={busy} type="submit" variant="primary">
        {label}
      </Button>
    </div>
  );
}

/** What to sync and who reads it, as the steps of connecting or as one form to edit. */
export function TargetForm({
  busy,
  connector,
  mode,
  onCancel,
  onSubmit,
}: {
  busy: boolean;
  connector: GithubConnectorStatus | null;
  mode: "connect" | "edit";
  onCancel: () => void;
  onSubmit: (
    target: { repository: string; branch: string; pathPrefix: string; readers: UploadReaders },
    token: string,
  ) => Promise<boolean>;
}) {
  const [repository, setRepository] = useState(connector?.repository ?? "");
  const [branch, setBranch] = useState(connector?.branch ?? "");
  const [pathPrefix, setPathPrefix] = useState(connector?.pathPrefix ?? "");
  const [choice, setChoice] = useState<ReadersChoice>(
    connector ? groupsFor(connector.readers) : { scope: "departments", groups: ["Engineering"] },
  );
  const [token, setToken] = useState("");
  const readers = chosenReaders(choice);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (readers && (await onSubmit({ repository, branch, pathPrefix, readers }, token))) {
      setToken("");
    }
  }

  const source = (
    <div className="flex flex-col gap-4">
      <Field
        autoComplete="off"
        label="Repository"
        onChange={(event) => setRepository(event.target.value)}
        placeholder="your-org/handbook"
        required
        value={repository}
      />
      <div className="grid grid-cols-2 gap-3">
        <Field
          autoComplete="off"
          label="Branch"
          onChange={(event) => setBranch(event.target.value)}
          placeholder={mode === "connect" ? "Default branch" : "main"}
          required={mode === "edit"}
          value={branch}
        />
        <Field
          autoComplete="off"
          label="Path prefix"
          onChange={(event) => setPathPrefix(event.target.value)}
          placeholder="docs"
          value={pathPrefix}
        />
      </div>
      <p className="text-xs leading-4 text-muted-foreground">
        {pathPrefix.trim() === ""
          ? "Every Markdown and text file in the repository syncs."
          : "Only Markdown and text files under this folder sync."}
        {mode === "connect" ? " Git LFS files aren't supported." : null}
      </p>
    </div>
  );

  return (
    <form className="flex flex-col gap-5" onSubmit={(event) => void submit(event)}>
      {mode === "connect" ? (
        <Steps>
          <Step n={1} title="Choose what to sync">
            {source}
          </Step>
          <Step n={2} title={READERS_TITLE}>
            <ReadersPicker
              hideTitle
              note="Only these people see the files here. GitHub's own access isn't copied."
              onChange={setChoice}
              value={choice}
            />
          </Step>
          <Step n={3} title="Give read-only access">
            <TokenField onChange={setToken} repository={repository} value={token} />
          </Step>
        </Steps>
      ) : (
        <>
          {source}
          <ReadersPicker note="Changes apply after the next sync is promoted." onChange={setChoice} value={choice} />
        </>
      )}
      <FormActions busy={busy || !readers} label={mode === "edit" ? "Save changes" : "Connect GitHub"} onCancel={onCancel} />
    </form>
  );
}

function TokenForm({
  busy,
  repository,
  onCancel,
  onSubmit,
}: {
  busy: boolean;
  repository: string;
  onCancel: () => void;
  onSubmit: (token: string) => Promise<boolean>;
}) {
  const [token, setToken] = useState("");
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void onSubmit(token).then((done) => done && setToken(""));
      }}
    >
      <TokenField onChange={setToken} repository={repository} value={token} />
      <p className="text-xs leading-4 text-muted-foreground">
        The old token keeps working until you delete it on GitHub.
      </p>
      <FormActions busy={busy} label="Replace token" onCancel={onCancel} />
    </form>
  );
}
