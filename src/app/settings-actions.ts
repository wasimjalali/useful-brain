"use server";

import {
  mapAdminSettings,
  type BrainConfig,
} from "@/components/settings/settings-mapper";
import { brainJson } from "@/lib/cf/brain-client";
import {
  actionFailure,
  actionSuccess,
  type ActionResult,
} from "@/lib/rag/app-errors";
import type { PeopleResponse } from "@/lib/contracts/people";
import type { SettingsConnector, SettingsModelConfig } from "@/lib/contracts/settings-view";
import { parseWorkspaceBranding, type WorkspaceBranding } from "@/lib/workspace-branding";
import {
  GITHUB_COPY,
  type GithubConnectInput,
  type GithubConnectorMutation,
  type GithubConnectorResponse,
  type GithubEditInput,
  type GithubSyncInput,
  type GithubTokenInput,
} from "@/lib/contracts/github-connector";

export type AdminSettingsData = {
  config: SettingsModelConfig;
  connectors: SettingsConnector[];
  totalDocuments: number;
};

/** Admin only: Brain rejects both endpoints for anyone else. */
export async function loadAdminSettingsAction(): Promise<ActionResult<AdminSettingsData>> {
  try {
    const [config, people] = await Promise.all([
      brainJson<BrainConfig>("/config"),
      brainJson<PeopleResponse>("/admin/people"),
    ]);
    return actionSuccess({
      ...mapAdminSettings(config, people.activeDocuments),
      totalDocuments: people.activeDocuments,
    });
  } catch (error) {
    return actionFailure(error);
  }
}

/** Admin only: renames the company or product. Checked here and again in Brain, which refuses anyone but an admin. */
export async function saveWorkspaceAction(input: WorkspaceBranding): Promise<ActionResult<WorkspaceBranding>> {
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

const GITHUB = "/admin/connectors/github";

const PASSED_ON = new Set<string>([...Object.values(GITHUB_COPY), "Sign in to continue.", "You cannot access that resource."]);

/**
 * The GitHub connector actions. Each forwards only the named fields to Brain,
 * never logs the form and answers a failure only with known fixed copy, so no
 * error path can return the request body or the token.
 */
function githubFailure(error: unknown, fallback: string): ActionResult<never> {
  const result = actionFailure(error, { code: "INTERNAL_ERROR", message: fallback, retryable: true });
  if (!result.ok && !PASSED_ON.has(result.error.message)) {
    return { ok: false, error: { code: result.error.code, message: fallback, retryable: result.error.retryable } };
  }
  return result;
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
