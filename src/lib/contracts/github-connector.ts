import type { UploadReaders } from "./sources";

/** What Settings may know about the GitHub connector. Never the token, only whether one is stored. */
export type GithubConnectorStatus = {
  status: "connected" | "needs_token" | "revoked";
  hasToken: boolean;
  repository: string;
  branch: string;
  pathPrefix: string;
  readers: UploadReaders;
  revision: number;
  lastSync: { status: string; errorCode: string | null; finishedAt: number | null } | null;
};

/** Brain `GET /admin/connectors/github`. */
export type GithubConnectorResponse = { connector: GithubConnectorStatus | null };

/** Every write. `stale` means someone changed the row first and nothing was written. */
export type GithubConnectorMutation = { outcome: "updated" | "stale"; connector: GithubConnectorStatus };

export type GithubTargetInput = {
  repository: string;
  /** Blank on connect means the repository's default branch. Required on edit. */
  branch: string;
  pathPrefix: string;
  readers: UploadReaders;
};

export type GithubConnectInput = GithubTargetInput & { token: string; revision: number | null };
export type GithubEditInput = GithubTargetInput & { revision: number };
export type GithubTokenInput = { token: string; revision: number };
/** One key per Sync now click, so a retried request returns the same sync. */
export type GithubSyncInput = { idempotencyKey: string };

/**
 * Every message the GitHub routes send. Brain answers only with these, and the
 * web actions pass on only these, so a message can never carry a token.
 */
export const GITHUB_COPY = {
  repository: "Enter the repository as owner/name.",
  branch: "That branch name isn't valid.",
  pathPrefix: "That path prefix isn't valid.",
  token: "Use a fine-grained token. It starts with github_pat_.",
  readers: "Pick who can read these files.",
  revision: "Reload the connector and try again.",
  tokenRejected: "This token can't read that repository.",
  branchNotFound: "That branch doesn't exist.",
  rateLimited: "GitHub is rate limiting this token. Try again later.",
  moved: "That repository moved. Enter its new name.",
  unavailable: "GitHub didn't answer. Try again.",
  alreadyConnected: "GitHub is already connected. Edit it or replace the token.",
  syncRunning: "Wait for the running sync to finish.",
  keyUnavailable: "The connector key isn't set up. The operator needs to add it.",
  syncKey: "Reload the connector and try again.",
  draftBusy: "Promote or discard the current draft first.",
  syncNeedsToken: "GitHub rejected the token. Replace it to sync again.",
  notConnected: "Connect GitHub to sync.",
} as const;
