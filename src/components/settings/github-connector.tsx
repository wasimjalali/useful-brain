"use client";

import { useEffect, useState, type FormEvent } from "react";

import {
  connectGithubAction,
  disconnectGithubAction,
  editGithubAction,
  listGithubRepositoriesAction,
  loadGithubConnectorAction,
  replaceGithubTokenAction,
  syncGithubAction,
} from "@/app/settings-actions";
import { ConfirmDialog } from "@/components/admin/sources/confirm-dialog";
import { ProblemAlert } from "@/components/auth/problem-alert";
import { problemText } from "@/components/auth/sign-in-again";
import { ConnectorLogo } from "@/components/connector-logo";
import {
  ConnectorHeader,
  ConnectorLoading,
  EditableRow,
  FormEnd,
  NextButton,
  NotSetUp,
  Step,
  StepLink,
  Steps,
  SummaryLine,
  usePanelFocus,
  WhatChanged,
  When,
} from "@/components/settings/connector-parts";
import { SYNC_LABEL } from "@/components/settings/drive-status";
import { githubSummary, githubSyncReason, isGithubMoving } from "@/components/settings/github-status";
import {
  chosenReaders,
  READERS_TITLE,
  ReadersForm,
  readersLabel,
  ReadersPicker,
  type ReadersChoice,
} from "@/components/settings/readers-picker";
import { onlyRepository, readRepositoryText } from "@/components/settings/repository-text";
import { SettingsGroup, SettingsRow } from "@/components/settings/settings-rows";
import { matching, SourcePicker, type SourceListing, type SourceOption } from "@/components/settings/source-picker";
import { useConnector, type LiveConnector } from "@/components/settings/use-connector";
import { groupsFor } from "@/lib/contracts/admin-manage-view";
import {
  GITHUB_COPY,
  type GithubConnectorMutation,
  type GithubConnectorResponse,
  type GithubConnectorStatus,
  type GithubRepositoryOption,
} from "@/lib/contracts/github-connector";
import type { UploadReaders } from "@/lib/contracts/sources";
import { rejectedAction } from "@/lib/rag/app-errors";
import { Button } from "@/ui/button";
import { Field } from "@/ui/field";

const STALE = "Someone changed this connector first. Check it and try again.";
const READERS_NOTE = "Only these people see the files here. GitHub's own access isn't copied.";
const EDIT_NOTE = "Changes apply after the next sync is promoted.";
const EDIT = { repository: "Edit repository", readers: "Edit readers", token: "Replace token" } as const;
type Editing = keyof typeof EDIT;

export type GithubLive = LiveConnector<GithubConnectorResponse, GithubConnectorMutation>;

const moving = ({ connector }: GithubConnectorResponse) => connector !== null && isGithubMoving(connector);
const merge = (data: GithubConnectorResponse, change: GithubConnectorMutation): GithubConnectorResponse => ({
  ...data,
  connector: change.connector,
});

export function useGithub(enabled: boolean): GithubLive {
  return useConnector({ enabled, load: loadGithubConnectorAction, moving, merge });
}

/**
 * GitHub's own page for a new token, filled in as this connector needs it: read-only contents, and the owner once the
 * repository is known. The admin still picks the repositories there.
 */
function newTokenUrl(repository: string | null): string {
  const url = new URL("https://github.com/settings/personal-access-tokens/new");
  url.searchParams.set("name", "Useful Brain sync");
  url.searchParams.set("contents", "read");
  if (repository) url.searchParams.set("target_name", repository.split("/")[0]!);
  return url.href;
}

/** Whole enough to ask GitHub about. Brain has the exact rule. */
const looksWhole = (token: string) => token.startsWith("github_pat_") && token.length > 30;

function tokenError(token: string): string | undefined {
  return token !== "" && !"github_pat_".startsWith(token.slice(0, 11)) ? GITHUB_COPY.token : undefined;
}

function TokenField({
  value,
  onChange,
  hint,
  refusal,
}: {
  value: string;
  onChange: (value: string) => void;
  hint: string;
  /** What GitHub said about the token. */
  refusal?: string;
}) {
  return (
    <Field
      autoComplete="off"
      error={tokenError(value) ?? refusal}
      hint={hint}
      label="Fine-grained token"
      onChange={(event) => onChange(event.target.value.trim())}
      placeholder="github_pat_"
      required
      spellCheck={false}
      type="password"
      value={value}
    />
  );
}

export type GithubDraft = {
  token: string;
  query: string;
  /** The repository to connect. */
  picked: SourceOption | null;
  /** Where the pick came from: the token's list, the field's own text or the connection being made again. */
  from: "list" | "text" | "saved";
  /** Blank is the repository's default branch. */
  branch: string;
  pathPrefix: string;
  more: boolean;
  choice: ReadersChoice;
};

export function newGithubDraft(connector: GithubConnectorStatus | null): GithubDraft {
  return {
    token: "",
    query: "",
    picked: connector ? { value: connector.repository, title: connector.repository } : null,
    from: "saved",
    branch: connector?.branch ?? "",
    pathPrefix: connector?.pathPrefix ?? "",
    more: false,
    choice: connector ? groupsFor(connector.readers) : { scope: "departments", groups: ["Engineering"] },
  };
}

function toOption({ repository, private: own }: GithubRepositoryOption): SourceOption {
  return { value: repository, title: repository, note: own ? undefined : "Public" };
}

/** What the draft becomes when the field changes: a whole name or link there is the pick, listed or not. */
function typedInto(draft: GithubDraft, query: string, repositories: GithubRepositoryOption[]): GithubDraft {
  const read = readRepositoryText(query);
  const known = read && repositories.find((item) => item.repository.toLowerCase() === read.repository.toLowerCase());
  if (read) {
    return {
      ...draft,
      query,
      picked: known ? toOption(known) : { value: read.repository, title: read.repository, note: /github\.com\//i.test(query) ? "From your link" : "As typed" },
      from: known ? "list" : "text",
      branch: read.branch ?? known?.defaultBranch ?? "",
      pathPrefix: read.pathPrefix ?? "",
      more: draft.more || read.branch !== undefined,
    };
  }
  return draft.from === "text" ? { ...draft, query, picked: null, branch: "", pathPrefix: "" } : { ...draft, query };
}

/** What the draft becomes with another token: a pick from the old token's list goes, and what's typed is read again. */
function withToken(draft: GithubDraft, token: string): GithubDraft {
  return draft.from === "list" ? typedInto({ ...draft, token, from: "text" }, draft.query, []) : { ...draft, token };
}

function syncScope(branch: string, pathPrefix: string): string {
  const where = pathPrefix.trim() === "" ? "" : ` in ${pathPrefix.trim()}`;
  return `Syncs Markdown and text files${where} on ${branch.trim() === "" ? "the default branch" : branch.trim()}.`;
}

function BranchAndFolder({
  branch,
  pathPrefix,
  branchRequired = false,
  onBranch,
  onPathPrefix,
}: {
  branch: string;
  pathPrefix: string;
  branchRequired?: boolean;
  onBranch: (value: string) => void;
  onPathPrefix: (value: string) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field
        autoComplete="off"
        label="Branch"
        onChange={(event) => onBranch(event.target.value)}
        placeholder="Default branch"
        required={branchRequired}
        spellCheck={false}
        value={branch}
      />
      <Field
        autoComplete="off"
        label="Folder"
        onChange={(event) => onPathPrefix(event.target.value)}
        placeholder="Whole repository"
        spellCheck={false}
        value={pathPrefix}
      />
    </div>
  );
}

/** The steps of connecting, still: the form around it asks GitHub and Brain. */
export function GithubConnectSteps({
  draft,
  listing,
  repositories,
  onDraft,
  onRetry,
}: {
  draft: GithubDraft;
  listing: SourceListing;
  repositories: GithubRepositoryOption[];
  onDraft: (draft: GithubDraft) => void;
  onRetry: () => void;
}) {
  const { picked, branch, pathPrefix, more } = draft;
  // A refused token is the first step's problem, so it's said on the token's field, not over the repositories.
  const refusal = listing.status === "failed" && listing.message === GITHUB_COPY.tokenRefused ? listing.message : undefined;
  return (
    <Steps>
      <Step
        aside={<StepLink href={newTokenUrl(picked?.value ?? null)}>Create a token on GitHub</StepLink>}
        n={1}
        title="Paste a read-only token"
      >
        <TokenField
          hint="The link asks for read-only contents. On GitHub, give it only the repository to sync."
          onChange={(token) => onDraft(withToken(draft, token))}
          refusal={refusal}
          value={draft.token}
        />
      </Step>
      <Step n={2} title="Pick the repository">
        <SourcePicker
          emptyNote="This token can't read any repository yet. Paste a repository's link, or change the token on GitHub."
          label="Repository"
          listing={refusal ? { status: "idle" } : listing}
          onPick={(option) => {
            if (option.value === picked?.value) return;
            const known = repositories.find((item) => item.repository === option.value);
            onDraft({ ...draft, picked: option, from: "list", branch: known?.defaultBranch ?? "", pathPrefix: "" });
          }}
          onQuery={(query) => onDraft(typedInto(draft, query, repositories))}
          onRetry={onRetry}
          placeholder="Find a repository or paste its link"
          query={draft.query}
          shown={matching(repositories.map(toOption), draft.query, picked)}
          value={picked?.value ?? null}
        />
        {picked ? (
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-3">
              <p className="min-w-0 text-xs leading-4 wrap-anywhere text-muted-foreground">{syncScope(branch, pathPrefix)}</p>
              <div className="-mr-3 shrink-0">
                <Button aria-expanded={more} onClick={() => onDraft({ ...draft, more: !more })} size={32} variant="ghost">
                  {more ? "Fewer options" : "More options"}
                </Button>
              </div>
            </div>
            {more ? (
              <BranchAndFolder
                branch={branch}
                onBranch={(value) => onDraft({ ...draft, branch: value })}
                onPathPrefix={(value) => onDraft({ ...draft, pathPrefix: value })}
                pathPrefix={pathPrefix}
              />
            ) : null}
          </div>
        ) : null}
      </Step>
      <Step n={3} title={READERS_TITLE}>
        <ReadersPicker hideTitle note={READERS_NOTE} onChange={(choice) => onDraft({ ...draft, choice })} value={draft.choice} />
      </Step>
    </Steps>
  );
}

type Asked = { key: string; repositories: GithubRepositoryOption[]; listing: SourceListing };
/** A paste is asked about at once; typing by hand settles first. */
const TOKEN_SETTLE_MS = 250;

function GithubConnectForm({
  connector,
  busy,
  problem,
  onSubmit,
}: {
  /** The disconnected repository being connected again. */
  connector: GithubConnectorStatus | null;
  busy: boolean;
  problem: string | null;
  onSubmit: (target: { repository: string; branch: string; pathPrefix: string; readers: UploadReaders }, token: string) => void;
}) {
  const [draft, setDraft] = useState(() => newGithubDraft(connector));
  const [asked, setAsked] = useState<Asked | null>(null);
  const [attempt, setAttempt] = useState(0);
  const { token, picked } = draft;
  const key = looksWhole(token) ? `${attempt}:${token}` : null;

  useEffect(() => {
    if (key === null) return;
    let live = true;
    const timer = setTimeout(() => {
      void listGithubRepositoriesAction({ token })
        .catch((rejected: unknown) => rejectedAction("github_repositories", rejected))
        .then((result) => {
          if (!live) return;
          if (!result.ok) {
            setAsked({ key, repositories: [], listing: { status: "failed", message: problemText(result.error), retry: result.error.retryable } });
            return;
          }
          const { repositories, more } = result.data;
          setAsked({ key, repositories, listing: { status: "ready", options: repositories.map(toOption), more } });
          setDraft((current) => {
            const only = more ? null : onlyRepository(repositories);
            if (current.picked || current.query !== "" || !only) return current;
            return { ...current, picked: toOption(only), from: "list", branch: only.defaultBranch, pathPrefix: "" };
          });
        });
    }, TOKEN_SETTLE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key, token]);

  const current = asked?.key === key ? asked : null;
  const listing: SourceListing = key === null ? { status: "idle" } : (current?.listing ?? { status: "loading" });
  const readers = chosenReaders(draft.choice);
  const ready = token !== "" && !tokenError(token) && picked !== null && readers !== null;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || busy) return;
    onSubmit({ repository: picked.value, branch: draft.branch.trim(), pathPrefix: draft.pathPrefix.trim(), readers }, token);
  }

  return (
    <form className="flex flex-col gap-5" onSubmit={submit}>
      <GithubConnectSteps
        draft={draft}
        listing={listing}
        onDraft={setDraft}
        onRetry={() => setAttempt((value) => value + 1)}
        repositories={current?.repositories ?? []}
      />
      <FormEnd disabled={busy || !ready} problem={problem} submitLabel={busy ? "Connecting" : "Connect and sync"} />
    </form>
  );
}

type RowFormProps = { connector: GithubConnectorStatus; busy: boolean; problem: string | null; onCancel: () => void };
type GithubTarget = Pick<GithubConnectorStatus, "repository" | "branch" | "pathPrefix" | "readers">;

function RepositoryForm({ connector, busy, problem, onCancel, onSave }: RowFormProps & { onSave: (target: GithubTarget) => void }) {
  const [repository, setRepository] = useState(connector.repository);
  const [branch, setBranch] = useState(connector.branch);
  const [pathPrefix, setPathPrefix] = useState(connector.pathPrefix);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSave({ repository: readRepositoryText(repository)?.repository ?? repository, branch, pathPrefix, readers: connector.readers });
      }}
    >
      <Field
        autoComplete="off"
        label="Repository"
        onChange={(event) => {
          const read = readRepositoryText(event.target.value);
          setRepository(event.target.value);
          if (read?.branch !== undefined) {
            setBranch(read.branch);
            setPathPrefix(read.pathPrefix ?? "");
          }
        }}
        required
        spellCheck={false}
        value={repository}
      />
      <BranchAndFolder branch={branch} branchRequired onBranch={setBranch} onPathPrefix={setPathPrefix} pathPrefix={pathPrefix} />
      <p className="text-xs leading-4 text-muted-foreground">{EDIT_NOTE}</p>
      <FormEnd disabled={busy} onCancel={onCancel} problem={problem} submitLabel="Save repository" />
    </form>
  );
}

function TokenForm({ connector, busy, problem, onCancel, onSave }: RowFormProps & { onSave: (token: string) => void }) {
  const [token, setToken] = useState("");
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(token);
      }}
    >
      <TokenField hint="The old token keeps working until you delete it on GitHub." onChange={setToken} value={token} />
      <div>
        <StepLink href={newTokenUrl(connector.repository)}>Create a token on GitHub</StepLink>
      </div>
      <FormEnd
        disabled={busy || !looksWhole(token)}
        onCancel={onCancel}
        problem={problem}
        submitLabel={connector.status === "needs_token" ? "Save and sync" : "Save token"}
      />
    </form>
  );
}

/** The connected repository: its settings, each edited where it shows, then what the last sync found. */
export function GithubView({
  connector,
  busy,
  problem,
  editing,
  onEditing,
  onTarget,
  onToken,
  onDisconnect,
}: {
  connector: GithubConnectorStatus;
  busy: boolean;
  problem: string | null;
  editing: Editing | null;
  onEditing: (editing: Editing | null) => void;
  onTarget: (target: GithubTarget) => void;
  onToken: (token: string) => void;
  onDisconnect: () => void;
}) {
  const { repository, branch, pathPrefix, readers, lastSync, lastChange } = connector;
  const summary = githubSummary(connector);
  const reason = githubSyncReason(lastSync);
  const form = { connector, busy, problem, onCancel: () => onEditing(null) };
  const row = (id: Editing) => ({ editLabel: EDIT[id], editing: editing === id, disabled: busy, onEdit: () => onEditing(id) });
  return (
    <>
      <SettingsGroup>
        <EditableRow {...row("repository")} title="Repository" value={`${repository}, ${pathPrefix || "all files"} on ${branch}`}>
          <RepositoryForm {...form} onSave={onTarget} />
        </EditableRow>
        <EditableRow {...row("readers")} title="Readers" value={readersLabel(readers)}>
          <ReadersForm {...form} note={EDIT_NOTE} onSave={(next) => onTarget({ repository, branch, pathPrefix, readers: next })} readers={readers} />
        </EditableRow>
        <SettingsRow
          // The line at the top already says why when the failure is what matters now.
          description={reason !== null && !summary.detail?.includes(reason) ? reason : undefined}
          title="Last sync"
          wrap
        >
          {lastSync ? (
            <span>
              {(SYNC_LABEL as Record<string, string>)[lastSync.status] ?? lastSync.status}
              {lastSync.finishedAt ? (
                <>
                  , <When at={lastSync.finishedAt} />
                </>
              ) : null}
            </span>
          ) : (
            "Never"
          )}
        </SettingsRow>
        <EditableRow
          {...row("token")}
          buttonLabel="Replace"
          title="Token"
          value={connector.status === "needs_token" ? "GitHub refused it" : connector.hasToken ? "Stored, read-only" : "None"}
        >
          <TokenForm {...form} onSave={onToken} />
        </EditableRow>
        <SettingsRow description="Stops syncing and removes the token. Files already live stay." title="Disconnect" wrap>
          <Button disabled={busy} onClick={onDisconnect} size={32}>
            Disconnect
          </Button>
        </SettingsRow>
      </SettingsGroup>
      {lastChange && lastChange.changes.length > 0 ? <WhatChanged {...lastChange} key={lastChange.at} /> : null}
    </>
  );
}

/**
 * Settings, Documents, GitHub: the one repository, how it's doing and every setting in place, or the steps to connect
 * it. The token lives in its form only: it's never filled in and never shown again.
 */
export function GithubConnector({ live, onBack }: { live: GithubLive; onBack: () => void }) {
  const { data, at, busy, problem } = live;
  const connector = data?.connector ?? null;
  const canConnect = data?.keyReady !== false;
  const connected = connector !== null && connector.status !== "revoked";
  // The open form, with the revision it was opened on: what it sends, so a change made meanwhile is never overwritten.
  // Opened to replace a refused token, its field is ready.
  const [form, setForm] = useState<{ id: Editing; revision: number } | null>(
    connector?.status === "needs_token" ? { id: "token", revision: connector.revision } : null,
  );
  const editing = form?.id ?? null;
  const [notice, setNotice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const { root, heading, focusNext, keepFocus } = usePanelFocus(busy, editing === null ? "heading" : null);

  const summary = connector ? githubSummary(connector) : null;
  const message = problem?.message ?? null;
  const inForm = editing !== null || (data !== null && !connected && canConnect);

  function edit(next: Editing | null) {
    live.clear();
    setNotice(null);
    if (next === null && editing) focusNext(EDIT[editing]);
    setForm(next && connector ? { id: next, revision: connector.revision } : null);
  }

  /** Runs a change. Focus stays on what ran it; one that lands closes its form, and focus goes where `then` says. */
  async function change(work: () => Promise<GithubConnectorMutation | null>, then?: string) {
    setNotice(null);
    keepFocus();
    const done = await work();
    if (!done) return;
    if (then !== undefined) focusNext(then);
    setForm(null);
    if (done.outcome === "stale") setNotice(STALE);
  }

  return (
    <section className="flex flex-col gap-4" ref={root}>
      <ConnectorHeader
        action={
          summary && connected && summary.next !== "token" ? (
            <NextButton
              busy={busy}
              next={summary.next}
              onNext={(next) => {
                if (next === "sync") void change(() => live.sync("github", (idempotencyKey) => syncGithubAction({ idempotencyKey })));
              }}
              variant="primary"
            />
          ) : null
        }
        backLabel="Documents"
        detail={summary?.detail}
        headingRef={heading}
        logo={<ConnectorLogo id="github" />}
        line={summary ? <SummaryLine now={at} summary={summary} /> : null}
        onBack={onBack}
        title="GitHub"
      />
      {message && !inForm ? (
        <ProblemAlert action={problem?.retry ? { label: "Retry", onClick: live.refresh } : undefined}>{message}</ProblemAlert>
      ) : null}
      {notice ? (
        <p className="text-xs leading-4 text-muted-foreground" role="status">
          {notice}
        </p>
      ) : null}
      {data === null && !problem ? <ConnectorLoading /> : null}
      {data !== null && !connected && !canConnect ? <NotSetUp id="github">{GITHUB_COPY.notSetUp}</NotSetUp> : null}
      {data !== null && !connected && canConnect ? (
        <GithubConnectForm
          busy={busy}
          connector={connector}
          key={connector?.revision ?? "new"}
          onSubmit={(target, token) =>
            void change(
              () => live.write(() => connectGithubAction({ ...target, token, revision: connector?.revision ?? null })),
              "heading",
            )
          }
          problem={message}
        />
      ) : null}
      {connected ? (
        <GithubView
          busy={busy}
          connector={connector}
          editing={editing}
          onDisconnect={() => setConfirming(true)}
          onEditing={edit}
          onTarget={(target) => {
            if (form) void change(() => live.write(() => editGithubAction({ ...target, revision: form.revision })), EDIT[form.id]);
          }}
          onToken={(token) => {
            if (form) void change(() => live.write(() => replaceGithubTokenAction({ token, revision: form.revision })), EDIT.token);
          }}
          problem={message}
        />
      ) : null}
      {confirming ? (
        <ConfirmDialog
          body="Useful Brain removes the token and stops syncing. The token keeps working until you delete it on GitHub. Files already promoted stay until you remove them in a draft."
          busy={busy}
          confirmLabel="Disconnect"
          onCancel={() => setConfirming(false)}
          // Closed either way: a failure's message shows on the panel, which the confirm would cover.
          onConfirm={() => void change(() => live.write(disconnectGithubAction), "heading").then(() => setConfirming(false))}
          title="Disconnect GitHub?"
        />
      ) : null}
    </section>
  );
}
