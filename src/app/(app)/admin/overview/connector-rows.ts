import type { ConnectorSummary } from "@/components/settings/connector-summary";
import { statusLine } from "@/components/settings/connector-summary";
import { driveOverview } from "@/components/settings/drive-status";
import { githubSummary } from "@/components/settings/github-status";
import type { SystemRowView } from "@/lib/contracts/admin-insights-view";
import type { DriveConnectorResponse } from "@/lib/contracts/drive-connector";
import type { GithubConnectorResponse } from "@/lib/contracts/github-connector";

/** What every connector row's id starts with. */
export const CONNECTOR_ROW = "connector-";
const SETTINGS = "/admin/overview?settings=connectors";
const SOURCES = "/admin/sources";

/** A connector's own state. `failed`: it couldn't be read. Null: this install has none to ask, as on the demo. */
export type ConnectorRead<T> = T | "failed" | null;

const STATUS: Record<ConnectorSummary["tone"], SystemRowView["status"]> = {
  success: "ok",
  warning: "warning",
  danger: "error",
  ink: "idle",
  muted: "idle",
  faint: "idle",
};

/**
 * The connected connectors as Overview's rows, in the words Settings has for them: only what Settings shows green is
 * healthy here. `system`: the other rows, whose Live documents may already say that the draft needs an admin.
 */
export function connectorRows(
  { drive, github }: { drive: ConnectorRead<DriveConnectorResponse>; github: ConnectorRead<GithubConnectorResponse> },
  system: SystemRowView[],
  now: number,
): SystemRowView[] {
  const draftSaid = system.some((row) => row.id.startsWith("index-draft_") && row.status !== "ok");
  const unread = (id: string, name: string): SystemRowView => ({ id, name, status: "error", detail: "Couldn't load", href: SETTINGS });
  const rowOf = (id: string, name: string, subject: string, summary: ConnectorSummary, extra: string | null): SystemRowView => {
    const inSources = summary.next === "sources";
    const status = inSources && draftSaid ? "idle" : STATUS[summary.tone];
    return {
      id,
      name: status === "warning" || status === "error" ? `${name}, ${subject}` : name,
      status,
      detail: [statusLine(summary, now), extra].filter(Boolean).join(" · "),
      href: inSources ? SOURCES : SETTINGS,
    };
  };

  const rows: SystemRowView[] = [];
  const githubId = `${CONNECTOR_ROW}github`;
  if (github === "failed") rows.push(unread(githubId, "GitHub"));
  else if (github?.connector && github.connector.status !== "revoked") {
    const { connector } = github;
    rows.push(rowOf(githubId, "GitHub", connector.repository.split("/")[1]!, githubSummary(connector), null));
  }
  const driveId = `${CONNECTOR_ROW}drive`;
  if (drive === "failed") rows.push(unread(driveId, "Google Drive"));
  else {
    const overview = drive && driveOverview(drive.folders);
    if (overview) rows.push(rowOf(driveId, "Google Drive", overview.subject, overview.summary, overview.extra));
  }
  return rows;
}
