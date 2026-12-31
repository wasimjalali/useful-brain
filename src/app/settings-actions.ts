"use server";

import { mapAdminSettings } from "@/components/settings/settings-mapper";
import { brainJson } from "@/lib/cf/brain-client";
import {
  actionFailure,
  actionSuccess,
  AppError,
  type ActionResult,
} from "@/lib/rag/app-errors";
import { SUPPORT_DESK_CONNECTOR_ID, type BrainConfig } from "@/lib/contracts/brain-config";
import { CHAT_FILES_ID } from "@/lib/contracts/chat-files";
import { isChatRetention, type ChatRetention, type ChatRetentionView } from "@/lib/contracts/chat-retention";
import { CONNECTED_APPS_ID, type ConnectedAppsResponse } from "@/lib/contracts/connected-apps";
import type { PeopleCountResponse } from "@/lib/contracts/people";
import type { PasswordChange, SettingsConnector, SettingsModelConfig } from "@/lib/contracts/settings-view";
import {
  DRIVE_COPY,
  type DriveAutoPublishInput,
  type DriveCheckInput,
  type DriveCheckResponse,
  type DriveConnectInput,
  type DriveConnectorResponse,
  type DriveFolderAction,
  type DriveFolderMutation,
  type DriveNestedResponse,
  type DriveReadersInput,
  type DriveSharedResponse,
  type DriveSyncInput,
} from "@/lib/contracts/drive-connector";
import type { UploadReaders } from "@/lib/contracts/sources";
import { parseWorkspaceBranding, type WorkspaceBranding, type WorkspaceNames } from "@/lib/workspace-branding";
import {
  GITHUB_COPY,
  type GithubConnectInput,
  type GithubConnectorMutation,
  type GithubConnectorResponse,
  type GithubEditInput,
  type GithubRepositoriesInput,
  type GithubRepositoriesResponse,
  type GithubSyncInput,
  type GithubTokenInput,
} from "@/lib/contracts/github-connector";

export type AdminSettingsData = {
  config: SettingsModelConfig;
  connectors: SettingsConnector[];
  chats: ChatRetentionView | null;
  totalDocuments: number;
};

/** Admin only: Brain rejects both endpoints for anyone else. */
export async function loadAdminSettingsAction(): Promise<ActionResult<AdminSettingsData>> {
  try {
    const [config, counts] = await Promise.all([
      brainJson<BrainConfig>("/config"),
      brainJson<PeopleCountResponse>("/admin/people/count"),
    ]);
    return actionSuccess({
      ...mapAdminSettings(config, counts.uploadedDocuments),
      totalDocuments: counts.activeDocuments,
    });
  } catch (error) {
    if (!(error instanceof AppError)) {
      // Not a Brain refusal: a bug here, such as a connector this build doesn't know. Say what, not just "failed".
      console.error("admin_settings_load_failed", error instanceof Error ? error.message : String(error));
    }
    return actionFailure(error);
  }
}

/**
 * Admin only: revokes Support desk or restores it, through Brain's connector state route, which refuses anyone else
 * and records who revoked it. Answers the row's new status.
 */
export async function setSupportDeskAction(
  status: "active" | "revoked",
): Promise<ActionResult<{ status: "connected" | "revoked" }>> {
  if (status !== "active" && status !== "revoked") {
    return { ok: false, error: { code: "VALIDATION_FAILED", message: "Pick revoke or restore.", retryable: false } };
  }
  try {
    const state = await brainJson<{ status: "active" | "revoked" }>("/admin/connectors/state", {
      method: "POST",
      json: { connectorId: SUPPORT_DESK_CONNECTOR_ID, status },
    });
    return actionSuccess({ status: state.status === "active" ? "connected" : "revoked" });
  } catch (error) {
    return actionFailure(error, {
      code: "INTERNAL_ERROR",
      message: "Couldn't change Support desk. Try again.",
      retryable: true,
    });
  }
}

/** Admin only: turns Claude and ChatGPT access on or off for everyone. Off ends every connection at once. */
export async function setConnectedAppsAction(status: "active" | "revoked"): Promise<ActionResult<{ status: "on" | "off" }>> {
  return setSwitch(CONNECTED_APPS_ID, status, "Couldn't change Claude and ChatGPT. Try again.");
}

/** Admin only: turns files in chats on or off for everyone. Off, none can be added and none is read. */
export async function setChatFilesAction(status: "active" | "revoked"): Promise<ActionResult<{ status: "on" | "off" }>> {
  return setSwitch(CHAT_FILES_ID, status, "Couldn't change files in chats. Try again.");
}

async function setSwitch(
  connectorId: string,
  status: "active" | "revoked",
  failed: string,
): Promise<ActionResult<{ status: "on" | "off" }>> {
  if (status !== "active" && status !== "revoked") {
    return { ok: false, error: { code: "VALIDATION_FAILED", message: "Pick on or off.", retryable: false } };
  }
  try {
    const state = await brainJson<{ status: "active" | "revoked" }>("/admin/connectors/state", {
      method: "POST",
      json: { connectorId, status },
    });
    return actionSuccess({ status: state.status === "active" ? "on" : "off" });
  } catch (error) {
    return actionFailure(error, {
      code: "INTERNAL_ERROR",
      message: failed,
      retryable: true,
    });
  }
}

/** The caller's own password, never anyone else's: Brain takes the account from the session, View as or not. */
export async function changePasswordAction({ currentPassword, newPassword }: PasswordChange): Promise<ActionResult<null>> {
  try {
    await brainJson("/account/password", { method: "POST", json: { currentPassword, newPassword } });
    return actionSuccess(null);
  } catch (error) {
    return actionFailure(error, {
      code: "INTERNAL_ERROR",
      message: "Couldn't change your password. Try again.",
      retryable: true,
    });
  }
}

/** The caller's own link and connected apps, or no access while an admin has it off. */
export async function loadConnectedAppsAction(): Promise<ActionResult<ConnectedAppsResponse>> {
  try {
    return actionSuccess(await brainJson<ConnectedAppsResponse>("/connected-apps"));
  } catch (error) {
    return actionFailure(error, {
      code: "INTERNAL_ERROR",
      message: "Couldn't load your connected apps. Try again.",
      retryable: true,
    });
  }
}

/** Ends one of the caller's own connections, then answers what's left. */
export async function disconnectAppAction(id: string): Promise<ActionResult<ConnectedAppsResponse>> {
  try {
    await brainJson<unknown>("/connected-apps/disconnect", { json: { id } });
    return actionSuccess(await brainJson<ConnectedAppsResponse>("/connected-apps"));
  } catch (error) {
    return actionFailure(error, {
      code: "INTERNAL_ERROR",
      message: "Couldn't disconnect the app. Try again.",
      retryable: true,
    });
  }
}

/** Admin only: renames the company or product. Checked here and again in Brain, which refuses anyone but an admin. */
export async function saveWorkspaceAction(input: WorkspaceNames): Promise<ActionResult<WorkspaceBranding>> {
  const parsed = parseWorkspaceBranding({ companyName: input.companyName, productName: input.productName });
  if (!parsed.ok) {
    return { ok: false, error: { code: "VALIDATION_FAILED", message: parsed.message, retryable: false } };
  }
  try {
    return actionSuccess(await brainJson<WorkspaceBranding>("/admin/workspace", { method: "PUT", json: parsed.value }));
  } catch (error) {
    return actionFailure(error, { code: "INTERNAL_ERROR", message: "Couldn't save the names. Try again.", retryable: true });
  }
}

/** Admin only: how long everyone's chats are kept after their last message. Answers the rule as it is now. */
export async function setChatRetentionAction(months: ChatRetention): Promise<ActionResult<ChatRetentionView>> {
  if (!isChatRetention(months)) {
    return { ok: false, error: { code: "VALIDATION_FAILED", message: "Pick how long chats are kept.", retryable: false } };
  }
  try {
    return actionSuccess(await brainJson<ChatRetentionView>("/admin/chat-retention", { method: "PUT", json: { months } }));
  } catch (error) {
    return actionFailure(error, {
      code: "INTERNAL_ERROR",
      message: "Couldn't change how long chats are kept. Try again.",
      retryable: true,
    });
  }
}

const GITHUB = "/admin/connectors/github";

const REFUSALS = ["Sign in to continue.", "You cannot access that resource."];
const GITHUB_PASSED_ON = new Set<string>([...Object.values(GITHUB_COPY), ...REFUSALS]);

/** A failure with Brain's message only when it's one of the known fixed ones, and `fallback` in place of any other. */
function knownFailure(error: unknown, fallback: string, passedOn: ReadonlySet<string>): ActionResult<never> {
  const result = actionFailure(error, { code: "INTERNAL_ERROR", message: fallback, retryable: true });
  if (!result.ok && !passedOn.has(result.error.message)) {
    return { ok: false, error: { code: result.error.code, message: fallback, retryable: result.error.retryable } };
  }
  return result;
}

/**
 * The GitHub connector actions. Each forwards only the named fields to Brain,
 * never logs the form and answers a failure only with known fixed copy, so no
 * error path can return the request body or the token.
 */
function githubFailure(error: unknown, fallback: string): ActionResult<never> {
  return knownFailure(error, fallback, GITHUB_PASSED_ON);
}

async function githubWrite(path: string, json: Record<string, unknown>): Promise<ActionResult<GithubConnectorMutation>> {
  try {
    return actionSuccess(await brainJson<GithubConnectorMutation>(path, { method: "POST", json }));
  } catch (error) {
    return githubFailure(error, "Couldn't save the GitHub connector.");
  }
}

export async function loadGithubConnectorAction(): Promise<ActionResult<GithubConnectorResponse>> {
  try {
    return actionSuccess(await brainJson<GithubConnectorResponse>(GITHUB));
  } catch (error) {
    return githubFailure(error, "Couldn't load the GitHub connector.");
  }
}

/** What a pasted token can read. The token goes to Brain in the request body, is used once and is stored nowhere. */
export async function listGithubRepositoriesAction(
  input: GithubRepositoriesInput,
): Promise<ActionResult<GithubRepositoriesResponse>> {
  try {
    return actionSuccess(
      await brainJson<GithubRepositoriesResponse>(`${GITHUB}/repositories`, { method: "POST", json: { token: input.token } }),
    );
  } catch (error) {
    return githubFailure(error, "Couldn't read the repositories. Try again.");
  }
}

export async function connectGithubAction(input: GithubConnectInput): Promise<ActionResult<GithubConnectorMutation>> {
  const { repository, branch, pathPrefix, readers, token, revision } = input;
  return githubWrite(GITHUB, { repository, branch, pathPrefix, readers, token, revision });
}

export async function editGithubAction(input: GithubEditInput): Promise<ActionResult<GithubConnectorMutation>> {
  const { repository, branch, pathPrefix, readers, revision } = input;
  return githubWrite(`${GITHUB}/edit`, { repository, branch, pathPrefix, readers, revision });
}

export async function replaceGithubTokenAction(input: GithubTokenInput): Promise<ActionResult<GithubConnectorMutation>> {
  return githubWrite(`${GITHUB}/token`, { token: input.token, revision: input.revision });
}

export async function disconnectGithubAction(): Promise<ActionResult<GithubConnectorMutation>> {
  return githubWrite(`${GITHUB}/disconnect`, {});
}

export async function syncGithubAction(input: GithubSyncInput): Promise<ActionResult<GithubConnectorMutation>> {
  try {
    return actionSuccess(
      await brainJson<GithubConnectorMutation>(`${GITHUB}/sync`, { method: "POST", json: { idempotencyKey: input.idempotencyKey } }),
    );
  } catch (error) {
    return githubFailure(error, "Couldn't start the sync.");
  }
}

const DRIVE = "/admin/connectors/drive";
const DRIVE_PASSED_ON = new Set<string>([...Object.values(DRIVE_COPY), ...REFUSALS]);
const DRIVE_ACTIONS: readonly DriveFolderAction[] = ["pause", "resume", "disconnect"];
const DRIVE_LINK_MAX = 2000;

function refused(message: string): ActionResult<never> {
  return { ok: false, error: { code: "VALIDATION_FAILED", message, retryable: false } };
}

/** A server action takes whatever a caller posts, so its input is read as unknown fields. */
function fieldsOf(input: unknown): Record<string, unknown> {
  return input !== null && typeof input === "object" ? (input as Record<string, unknown>) : {};
}

/** An id or a key that's safe as one path segment. */
function isToken(value: unknown): value is string {
  return typeof value === "string" && /^[\w-]{1,100}$/.test(value);
}

function isRevision(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

/** The readers' shape, rebuilt from its named fields. Brain checks the names against the access vocabulary. */
function readersOf(value: unknown): UploadReaders | null {
  const { kind, names } = fieldsOf(value);
  if (kind === "everyone") return { kind };
  if (kind !== "departments" && kind !== "roles") return null;
  if (!Array.isArray(names) || names.length === 0 || names.length > 100) return null;
  return names.every(isToken) ? { kind, names: [...names] } : null;
}

async function driveWrite(path: string, json: Record<string, unknown>, fallback: string): Promise<ActionResult<DriveFolderMutation>> {
  try {
    return actionSuccess(await brainJson<DriveFolderMutation>(path, { method: "POST", json }));
  } catch (error) {
    return knownFailure(error, fallback, DRIVE_PASSED_ON);
  }
}

/**
 * The Google Drive actions (admin only, refused by Brain for anyone else). Each checks its input's shape, forwards only
 * the named fields and answers a failure only with DRIVE_COPY.
 */
export async function loadDriveConnectorAction(): Promise<ActionResult<DriveConnectorResponse>> {
  try {
    return actionSuccess(await brainJson<DriveConnectorResponse>(DRIVE));
  } catch (error) {
    return knownFailure(error, "Couldn't load Google Drive. Try again.", DRIVE_PASSED_ON);
  }
}

/** The folders shared with the address that can be connected. */
export async function loadSharedDriveFoldersAction(): Promise<ActionResult<DriveSharedResponse>> {
  try {
    return actionSuccess(await brainJson<DriveSharedResponse>(`${DRIVE}/shared`));
  } catch (error) {
    return knownFailure(error, "Couldn't read the shared folders. Try again.", DRIVE_PASSED_ON);
  }
}

/** The disconnected folders that sit inside a connected one. */
export async function loadNestedDriveFoldersAction(): Promise<ActionResult<DriveNestedResponse>> {
  try {
    return actionSuccess(await brainJson<DriveNestedResponse>(`${DRIVE}/nested`));
  } catch (error) {
    return knownFailure(error, "Couldn't check the disconnected folders.", DRIVE_PASSED_ON);
  }
}

/** The folder behind a pasted link. Nothing is connected or stored. */
export async function checkDriveLinkAction(input: DriveCheckInput): Promise<ActionResult<DriveCheckResponse>> {
  const { link } = fieldsOf(input);
  if (typeof link !== "string" || link.trim() === "" || link.length > DRIVE_LINK_MAX) return refused(DRIVE_COPY.link);
  try {
    return actionSuccess(await brainJson<DriveCheckResponse>(`${DRIVE}/check`, { method: "POST", json: { link: link.trim() } }));
  } catch (error) {
    return knownFailure(error, "Couldn't read that link. Try again.", DRIVE_PASSED_ON);
  }
}

export async function connectDriveAction(input: DriveConnectInput): Promise<ActionResult<DriveFolderMutation>> {
  const { link, readers } = fieldsOf(input);
  if (typeof link !== "string" || link.trim() === "" || link.length > DRIVE_LINK_MAX) return refused(DRIVE_COPY.link);
  const checked = readersOf(readers);
  if (!checked) return refused(DRIVE_COPY.readers);
  return driveWrite(DRIVE, { link: link.trim(), readers: checked }, "Couldn't connect the folder. Try again.");
}

export async function setDriveReadersAction(id: string, input: DriveReadersInput): Promise<ActionResult<DriveFolderMutation>> {
  const { readers, revision } = fieldsOf(input);
  if (!isToken(id) || !isRevision(revision)) return refused(DRIVE_COPY.revision);
  const checked = readersOf(readers);
  if (!checked) return refused(DRIVE_COPY.readers);
  return driveWrite(`${DRIVE}/${id}/readers`, { readers: checked, revision }, "Couldn't save the readers. Try again.");
}

export async function setDriveAutoPublishAction(
  id: string,
  input: DriveAutoPublishInput,
): Promise<ActionResult<DriveFolderMutation>> {
  const { on, revision } = fieldsOf(input);
  if (!isToken(id) || !isRevision(revision) || typeof on !== "boolean") return refused(DRIVE_COPY.revision);
  return driveWrite(`${DRIVE}/${id}/auto-publish`, { on, revision }, "Couldn't change publishing. Try again.");
}

export async function syncDriveAction(id: string, input: DriveSyncInput): Promise<ActionResult<DriveFolderMutation>> {
  const { idempotencyKey } = fieldsOf(input);
  if (!isToken(id) || !isToken(idempotencyKey)) return refused(DRIVE_COPY.syncKey);
  return driveWrite(`${DRIVE}/${id}/sync`, { idempotencyKey }, "Couldn't start the sync. Try again.");
}

/** Pause, resume or disconnect: safe to repeat, so there's no key and no revision. */
export async function changeDriveFolderAction(id: string, action: DriveFolderAction): Promise<ActionResult<DriveFolderMutation>> {
  if (!isToken(id) || !DRIVE_ACTIONS.includes(action)) return refused(DRIVE_COPY.revision);
  return driveWrite(`${DRIVE}/${id}/${action}`, {}, "Couldn't change the folder. Try again.");
}
