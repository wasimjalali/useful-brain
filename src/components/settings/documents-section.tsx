"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { createUploadAction, uploadStatusAction } from "@/app/admin-sources-actions";
import { putFileToRoute, UploadFlow, type UploadActions } from "@/components/admin/sources/upload-flow";
import { ProblemAlert } from "@/components/auth/problem-alert";
import { ConnectorLogo } from "@/components/connector-logo";
import { ConnectorHeader, SourcesLink, usePanelFocus } from "@/components/settings/connector-parts";
import { statusLine } from "@/components/settings/connector-summary";
import { DriveConnector, useDrive } from "@/components/settings/drive-connector";
import { countOf, driveOverview } from "@/components/settings/drive-status";
import { GithubConnector, useGithub } from "@/components/settings/github-connector";
import { githubSummary } from "@/components/settings/github-status";
import { Controls, Picture, Row, Rows } from "@/components/settings/section-parts";
import { connectorsIn } from "@/components/settings/settings-mapper";
import type { ConnectorProblem } from "@/components/settings/use-connector";
import { markPagesChanged } from "@/components/shell/page-freshness";
import { UsefulBrainMark } from "@/components/useful-brain-logo";
import type { DriveConnectorResponse } from "@/lib/contracts/drive-connector";
import type { GithubConnectorResponse } from "@/lib/contracts/github-connector";
import type { AdminSettings, ConnectorPanel, SettingsConnector } from "@/lib/contracts/settings-view";
import type { StatusTone } from "@/ui/status";

/** What the section shows in place of its picture and rows, or null for those. */
export type DocumentsView = ConnectorPanel | "uploads" | null;

type SourceId = Extract<SettingsConnector["id"], "uploads" | ConnectorPanel>;
type State = { line: string; tone?: StatusTone };

const NAME: Record<SourceId, string> = { uploads: "Uploads", github: "GitHub", "google-drive": "Google Drive" };
const isSource = (id: SettingsConnector["id"]): id is SourceId => Object.hasOwn(NAME, id);

/** What `/config` knows, until a source's own state is read and wherever it has none. */
const CONFIG_STATE: Partial<Record<SettingsConnector["status"], State>> = {
  connected: { line: "Connected", tone: "success" },
  needs_token: { line: "Needs a new token", tone: "warning" },
};
const NOT_CONNECTED: State = { line: "Not connected" };
const NOT_SET_UP: State = { line: "Not set up yet" };

export type Source = { id: SourceId; state: State; connected: boolean; opens: boolean };

/** GitHub's own state, read at `at`. */
export function githubState({ connector, keyReady }: GithubConnectorResponse, at: number): State {
  if (!connector || connector.status === "revoked") return keyReady === false ? NOT_SET_UP : NOT_CONNECTED;
  const summary = githubSummary(connector);
  return { line: statusLine(summary, at), tone: summary.tone };
}

/** Google Drive's, for all its folders together. */
export function driveState({ folders, shareAddress }: Pick<DriveConnectorResponse, "folders" | "shareAddress">, at: number): State {
  const overview = driveOverview(folders);
  if (!overview) return shareAddress === null ? NOT_SET_UP : NOT_CONNECTED;
  const { about, summary, extra } = overview;
  const line = statusLine(summary, at);
  return { line: about ? `${about}: ${line}` : extra ? `${line}, ${extra}` : line, tone: summary.tone };
}

/** A row for each source. `live` is the state of those that have one, null until it's read. */
export function sourcesOf(
  connectors: SettingsConnector[],
  { uploaded, total }: AdminSettings["documents"],
  live: Partial<Record<SourceId, State | null>>,
): Source[] {
  return connectorsIn("documents", connectors).flatMap(({ id, status, connectable }): Source[] => {
    if (!isSource(id)) return [];
    if (id === "uploads") {
      // Other people's private documents count among the uploads but not in the total, so where there are any the row
      // would say more than the picture.
      return [{ id, state: { line: uploaded <= total ? countOf(uploaded, "document") : "Files you add yourself" }, connected: true, opens: true }];
    }
    const state = live[id] ?? CONFIG_STATE[status] ?? NOT_CONNECTED;
    return [{ id, state, connected: state !== NOT_CONNECTED && state !== NOT_SET_UP, opens: connectable === true }];
  });
}

/** Where each connected source meets the library: its tile's middle to the library's, 60px a tile. */
function Lines({ sources }: { sources: number }) {
  const height = sources * 60 - 22;
  return (
    <svg aria-hidden="true" height={height} preserveAspectRatio="none" viewBox={`0 0 90 ${height}`}>
      {Array.from({ length: sources }, (_, index) => {
        const y = 19 + index * 60;
        return <path d={`M0 ${y}C50 ${y} 40 ${height / 2} 90 ${height / 2}`} key={index} />;
      })}
    </svg>
  );
}

/** The sources that are connected and how many documents are live, over a row for each source. Apart from the reading, so the design check can draw it. */
export function DocumentsOverview({
  sources,
  total,
  problem,
  onOpen,
  onRetry,
}: {
  sources: Source[];
  total: number;
  problem?: ConnectorProblem | null;
  onOpen: (id: SourceId) => void;
  onRetry?: () => void;
}) {
  const connected = sources.filter((source) => source.connected);
  return (
    <>
      <Picture>
        <div className="ub-set-flow">
          <div>
            {connected.map(({ id }) => (
              <ConnectorLogo id={id} key={id} />
            ))}
          </div>
          <Lines sources={connected.length} />
          <p className="ub-set-card ub-set-library">
            <UsefulBrainMark />
            <b>{total}</b> <small>{total === 1 ? "document" : "documents"}</small>
          </p>
        </div>
      </Picture>
      <Controls>
        <Rows>
          {sources.map(({ id, state, opens }) => (
            <Row
              focusKey={id}
              key={id}
              note={state.line}
              onOpen={opens ? () => onOpen(id) : undefined}
              tile={<ConnectorLogo id={id} />}
              title={NAME[id]}
              tone={state.tone}
            />
          ))}
        </Rows>
        {problem ? <ProblemAlert action={problem.retry && onRetry ? { label: "Retry", onClick: onRetry } : undefined}>{problem.message}</ProblemAlert> : null}
      </Controls>
    </>
  );
}

/** Where documents come from, or the one source being set up. GitHub's and Google Drive's rows and views read the same live state. */
export function DocumentsSection({
  connectors,
  documents,
  people,
  view,
  onView,
}: Pick<AdminSettings, "connectors" | "documents" | "people"> & {
  view: DocumentsView;
  onView: (view: DocumentsView) => void;
}) {
  const wired = (id: ConnectorPanel) => connectors.some((connector) => connector.id === id && connector.connectable === true);
  const github = useGithub(wired("github"));
  const drive = useDrive(wired("google-drive"));
  const { root, focusNext } = usePanelFocus(false, null);

  function show(next: DocumentsView) {
    github.clear();
    drive.clear();
    // What's known shows at once; anything that changed since shows when this answers.
    if (next === "github") github.refresh();
    if (next === "google-drive") drive.refresh();
    onView(next);
  }
  function back() {
    if (view) focusNext(view);
    show(null);
  }

  const sources = sourcesOf(connectors, documents, {
    github: github.data && githubState(github.data, github.at),
    "google-drive": drive.data && driveState(drive.data, drive.at),
  });
  const failed = [github, drive].filter((source) => source.problem);

  return (
    <section ref={root}>
      {view === null ? (
        <DocumentsOverview
          onOpen={show}
          onRetry={() => failed.forEach((source) => source.refresh())}
          problem={failed[0]?.problem}
          sources={sources}
          total={documents.total}
        />
      ) : (
        <div className="ub-set-setup">
          {view === "github" ? <GithubConnector live={github} onBack={back} /> : null}
          {view === "google-drive" ? <DriveConnector live={drive} onBack={back} /> : null}
          {view === "uploads" ? <Uploads onBack={back} people={people} /> : null}
        </div>
      )}
    </section>
  );
}

const UPLOAD: UploadActions = { createUpload: createUploadAction, uploadStatus: uploadStatusAction, putFile: putFileToRoute };

/** Sources' own upload, in this window, then the way to the draft it made. */
function Uploads({ people, onBack }: { people: number; onBack: () => void }) {
  const router = useRouter();
  const [added, setAdded] = useState(false);
  const { root, heading, focusNext } = usePanelFocus(false);
  // Sources and Overview show the draft too, also when they're the page behind this one.
  const changed = () => {
    markPagesChanged();
    router.refresh();
  };
  return (
    <section className="flex flex-col gap-4" ref={root}>
      <ConnectorHeader
        backLabel="Documents"
        detail={added ? "The files are in the draft. Nothing changes for readers until you promote it in Sources." : null}
        headingRef={heading}
        logo={<ConnectorLogo id="uploads" />}
        onBack={onBack}
        title={added ? "Files added" : "Upload documents"}
      />
      {added ? (
        <div>
          <SourcesLink variant="primary" />
        </div>
      ) : (
        <div className="-mx-4">
          <UploadFlow
            actions={UPLOAD}
            inPage
            onAdded={() => {
              changed();
              focusNext("heading");
              setAdded(true);
            }}
            onBatchSent={changed}
            onClose={(started) => {
              if (started) changed();
              onBack();
            }}
            peopleCount={people}
          />
        </div>
      )}
    </section>
  );
}

