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
import { CheckIcon, ArrowLeftIcon } from "@/components/icons";
import { ConfirmDialog } from "@/components/admin/sources/confirm-dialog";
import { syncFailureMessage } from "@/components/admin/sources/sources-mappers";
import { SettingsGroup, SettingsRow } from "@/components/settings/settings-rows";
import {
  groupsFor,
  readersFor,
  UPLOAD_DEPARTMENTS,
  UPLOAD_ROLES,
  type UploadScope,
} from "@/lib/contracts/admin-manage-view";
import type { GithubConnectorMutation, GithubConnectorStatus } from "@/lib/contracts/github-connector";
import type { SettingsConnector } from "@/lib/contracts/settings-view";
import type { ActionResult } from "@/lib/rag/app-errors";
import { Button } from "@/ui/button";
import { Field } from "@/ui/field";
import { FilterChip } from "@/ui/filter-chip";
import { InlineAlert } from "@/ui/inline-alert";
import { Segmented } from "@/ui/segmented";
import { StatusDot, type StatusTone } from "@/ui/status";

type Mode = "status" | "connect" | "edit" | "token";

const SCOPES = [
  { value: "everyone", label: "Everyone" },
  { value: "departments", label: "Departments" },
  { value: "roles", label: "Roles" },
];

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
  const label = sync.finishedAt ? `${status}, ${new Date(sync.finishedAt).toLocaleString()}` : status;
  // A failed sync says why, in the words Sources' sync history uses; a code with no copy shows as itself.
  return sync.errorCode ? `${label} · ${syncFailureMessage(sync.errorCode) ?? sync.errorCode}` : label;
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
    <section className="flex flex-col gap-3.5">
      <div className="flex items-center gap-2">
        <Button icon={<ArrowLeftIcon className="size-4" />} onClick={onBack} size={32} variant="ghost">
          Connectors
        </Button>
        <h3 className="text-base leading-5 font-semibold">GitHub</h3>
      </div>
      {error ? <InlineAlert>{error}</InlineAlert> : null}
      {notice ? <p className="text-xs leading-4 text-muted-foreground">{notice}</p> : null}
      {connector === undefined && !error ? <p className="text-xs leading-4 text-muted-foreground">Loading</p> : null}
      {connector && mode === "status" ? (
        <>
          {connector.status === "needs_token" ? (
            <InlineAlert action={{ label: "Replace token", onClick: () => setMode("token") }}>
              GitHub rejected the token. Replace it to sync again.
            </InlineAlert>
          ) : null}
          <SettingsGroup label="Repository">
            <SettingsRow title="Status">
              <span className="inline-flex items-center gap-1.5">
                <StatusDot tone={STATUS[connector.status].tone} />
                {STATUS[connector.status].label}
              </span>
            </SettingsRow>
            <SettingsRow title="Repository">{connector.repository}</SettingsRow>
            <SettingsRow title="Branch">{connector.branch}</SettingsRow>
            <SettingsRow title="Path prefix">{connector.pathPrefix || "Whole repository"}</SettingsRow>
            <SettingsRow title="Readers">{readersLabel(connector)}</SettingsRow>
            <SettingsRow title="Token">{connector.hasToken ? "Stored" : "None"}</SettingsRow>
            <SettingsRow title="Last sync">{lastSyncLabel(connector.lastSync)}</SettingsRow>
          </SettingsGroup>
          <div className="flex gap-2">
            {connector.status === "revoked" ? (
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
                <Button onClick={() => setMode("token")}>Replace token</Button>
                <Button onClick={() => setConfirming(true)} variant="ghost">
                  Disconnect
                </Button>
              </>
            )}
          </div>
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

function TokenField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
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
      <p className="text-xs leading-4 text-muted-foreground">
        Give it this one repository with Contents: Read-only and nothing else.
      </p>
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

function TargetForm({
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
    target: { repository: string; branch: string; pathPrefix: string; readers: NonNullable<ReturnType<typeof readersFor>> },
    token: string,
  ) => Promise<boolean>;
}) {
  const initial = connector ? groupsFor(connector.readers) : { scope: "departments" as UploadScope, groups: ["Engineering"] };
  const [repository, setRepository] = useState(connector?.repository ?? "");
  const [branch, setBranch] = useState(connector?.branch ?? "");
  const [pathPrefix, setPathPrefix] = useState(connector?.pathPrefix ?? "");
  const [scope, setScope] = useState<UploadScope>(initial.scope);
  const [groups, setGroups] = useState<string[]>(initial.groups);
  const [token, setToken] = useState("");
  const readers = readersFor(scope, groups);
  const choices = scope === "roles" ? UPLOAD_ROLES : UPLOAD_DEPARTMENTS;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (readers && (await onSubmit({ repository, branch, pathPrefix, readers }, token))) {
      setToken("");
    }
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)}>
      <Field
        autoComplete="off"
        label="Repository"
        onChange={(event) => setRepository(event.target.value)}
        placeholder="your-org/handbook"
        required
        value={repository}
      />
      <Field
        autoComplete="off"
        label="Branch"
        onChange={(event) => setBranch(event.target.value)}
        placeholder={mode === "connect" ? "Default branch" : "main"}
        required={mode === "edit"}
        value={branch}
      />
      <div className="flex flex-col gap-1.5">
        <Field
          autoComplete="off"
          label="Path prefix"
          onChange={(event) => setPathPrefix(event.target.value)}
          placeholder="docs"
          value={pathPrefix}
        />
        <p className="text-xs leading-4 text-muted-foreground">
          {pathPrefix.trim() === "" ? "Blank syncs every Markdown and text file in the repository." : "Only files under this folder sync."}
        </p>
      </div>
      <div className="flex flex-col gap-2.5">
        <span className="text-xs leading-4 font-medium text-muted-foreground">Who can read these</span>
        <div className="w-max">
          <Segmented
            label="Who can read these"
            onChange={(value) => {
              setScope(value as UploadScope);
              setGroups([]);
            }}
            options={SCOPES}
            value={scope}
          />
        </div>
        {scope === "everyone" ? null : (
          <div className="flex flex-wrap gap-1.5">
            {choices.map((group) => {
              const on = groups.includes(group);
              return (
                <FilterChip
                  key={group}
                  onClick={() => setGroups(on ? groups.filter((g) => g !== group) : [...groups, group])}
                  pressed={on}
                >
                  {on ? <CheckIcon className="size-3.5" strokeWidth={2} /> : null}
                  {group}
                </FilterChip>
              );
            })}
          </div>
        )}
        <p className="text-xs leading-4 text-muted-foreground">
          {mode === "edit"
            ? "Changes apply after the next sync is promoted."
            : "These readers decide who sees the files here. GitHub's own access isn't copied."}
        </p>
      </div>
      {mode === "connect" ? <TokenField onChange={setToken} value={token} /> : null}
      {mode === "connect" ? (
        <p className="text-xs leading-4 text-muted-foreground">Git LFS files aren&apos;t supported.</p>
      ) : null}
      <FormActions busy={busy || !readers} label={mode === "edit" ? "Save changes" : "Connect GitHub"} onCancel={onCancel} />
    </form>
  );
}

function TokenForm({
  busy,
  onCancel,
  onSubmit,
}: {
  busy: boolean;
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
      <TokenField onChange={setToken} value={token} />
      <p className="text-xs leading-4 text-muted-foreground">
        The old token keeps working until you delete it on GitHub.
      </p>
      <FormActions busy={busy} label="Replace token" onCancel={onCancel} />
    </form>
  );
}
