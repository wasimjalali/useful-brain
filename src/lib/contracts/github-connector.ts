import type { DriveChange, DriveDraftOutcome } from "./drive-connector";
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
  /**
   * The newest sync that opened a draft, what it held and what became of it; it can be older than `lastSync`.
   * `outdated` is true when it was made with another repository, branch, folder or readers than the ones above.
   */
  lastChange: { at: number; changes: DriveChange[]; outcome: DriveDraftOutcome; outdated: boolean } | null;
  /** Some draft is open in Sources, so a sync can't start. */
  draftOpen: boolean;
  /** The settings above aren't what's live: the newest sync read another place, or live files still have other readers. */
  unsynced: boolean;
  /** When its syncs started failing. Null while they work. */
  failingSince: number | null;
};

/** Brain `GET /admin/connectors/github`. */
export type GithubConnectorResponse = {
  connector: GithubConnectorStatus | null;
  /** This deployment has the key that seals a token. Without it GitHub can't be connected. */
  keyReady: boolean;
};

/** Every write. `stale` means someone changed the row first and nothing was written. */
export type GithubConnectorMutation = { outcome: "updated" | "stale"; connector: GithubConnectorStatus };

/** `POST /admin/connectors/github/repositories`: what a pasted token can read, last pushed first. Nothing is stored. */
export type GithubRepositoriesInput = { token: string };
export type GithubRepositoryOption = { repository: string; defaultBranch: string; private: boolean };
/** `more` is true when the list was cut short. */
export type GithubRepositoriesResponse = { repositories: GithubRepositoryOption[]; more: boolean };

type GithubTargetInput = {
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
  repository: "Enter the repository as owner/name, or paste its link.",
  branch: "That branch name isn't valid.",
  pathPrefix: "That folder isn't valid. Enter its path in the repository, such as docs.",
  token: "Use a fine-grained token. It starts with github_pat_.",
  readers: "Pick who can read these files.",
  revision: "Reload the connector and try again.",
  tokenRejected: "This token can't read that repository.",
  tokenRefused: "GitHub refused this token. Create a new one and paste it here.",
  branchNotFound: "That branch doesn't exist.",
  rateLimited: "GitHub is rate limiting this token. Try again later.",
  moved: "That repository moved. Enter its new name.",
  unavailable: "GitHub didn't answer. Try again.",
  alreadyConnected: "GitHub is already connected. Edit it or replace the token.",
  syncRunning: "Wait for the running sync to finish.",
  notSetUp: "GitHub isn't set up yet. The operator needs to add its key.",
  keyUnavailable: "The connector key isn't set up. The operator needs to add it.",
  syncKey: "Reload the connector and try again.",
  draftBusy: "Promote or discard the current draft first.",
  syncNeedsToken: "GitHub rejected the token. Replace it to sync again.",
  notConnected: "Connect GitHub to sync.",
} as const;
