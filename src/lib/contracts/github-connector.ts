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
