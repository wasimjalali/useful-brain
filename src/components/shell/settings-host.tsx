"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import type { WorkspaceIdentity } from "@/app/actions";
import { changePasswordAction, loadAdminSettingsAction, setChatFilesAction, setChatRetentionAction, setConnectedAppsAction, setSupportDeskAction } from "@/app/settings-actions";
import { problemText } from "@/components/auth/sign-in-again";
import type { FeatureId } from "@/components/settings/features-section";
import { useOwnSettings } from "@/components/settings/own-settings";
import { SETTINGS_WINDOW, SettingsDialog, type AdminState } from "@/components/settings/settings-dialog";
import { mapAccount } from "@/components/settings/settings-mapper";
import { rejectedAction } from "@/lib/rag/app-errors";
import type { ChatRetention } from "@/lib/contracts/chat-retention";
import type { ConnectorPanel, PasswordChange, SettingsSection } from "@/lib/contracts/settings-view";
import type { WorkspaceNames } from "@/lib/workspace-branding";
import { Button } from "@/ui/button";
import { Dialog } from "@/ui/dialog";

import { markPagesChanged } from "./page-freshness";

/** How each feature is turned on or off for everyone. */
const SET_FEATURE = {
  "chat-files": setChatFilesAction,
  "connected-apps": setConnectedAppsAction,
  "support-desk": setSupportDeskAction,
} satisfies Record<FeatureId, unknown>;

/**
 * The settings dialog, opened by `?settings=1` on any page. It opens at once at its full size; an admin's sections
 * fill in place when their data arrives, or show the error with Retry.
 */
export function SettingsHost({
  identity,
  initialPanel,
  initialSection,
  onClose,
  onSaveWorkspace,
}: {
  identity: WorkspaceIdentity | null;
  /** The connector it opens on, in Documents. It comes before `initialSection`. */
  initialPanel?: ConnectorPanel;
  /** The section it opens on, Look when left out. */
  initialSection?: SettingsSection;
  onClose: () => void;
  onSaveWorkspace: (names: WorkspaceNames) => Promise<string | null>;
}) {
  const router = useRouter();
  const isAdmin = identity?.isAdmin === true;
  const [admin, setAdmin] = useState<AdminState>({ status: "loading" });
  // Bumped by Retry to read the admin data again.
  const [attempt, setAttempt] = useState(0);
  const { own, refresh, disconnect } = useOwnSettings();

  useEffect(() => {
    if (!isAdmin) {
      return;
    }
    let cancelled = false;
    void loadAdminSettingsAction().then(
      (result) => {
        if (cancelled) {
          return;
        }
        setAdmin(
          result.ok
            ? { status: "ready", data: result.data }
            : // Only a refusal can't be helped by trying again.
              { status: "error", message: problemText(result.error), retryable: result.error.code !== "FORBIDDEN" },
        );
      },
      // The call itself failed (offline, a deploy): say so with Retry instead of loading forever.
      (error: unknown) => {
        console.error("admin_settings_load_rejected", error);
        if (!cancelled) {
          setAdmin({ status: "error", message: "Couldn't load the settings. Try again.", retryable: true });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [isAdmin, attempt]);

  if (!identity) {
    return (
      <Dialog ariaLabel="Settings" height={SETTINGS_WINDOW.height} onClose={onClose} top={SETTINGS_WINDOW.top} width={SETTINGS_WINDOW.width}>
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 text-center">
          <p className="text-base leading-5 text-foreground" role="alert">
            Couldn&apos;t load your account.
          </p>
          <Button onClick={onClose} variant="secondary">
            Close
          </Button>
        </div>
      </Dialog>
    );
  }

  // Turns a feature off or on, then shows Brain's answer on its switch.
  async function setFeature(id: FeatureId, status: "active" | "revoked"): Promise<string | null> {
    const result = await SET_FEATURE[id](status);
    if (!result.ok) {
      return problemText(result.error);
    }
    markPagesChanged();
    setAdmin((current) =>
      current.status === "ready"
        ? {
            status: "ready",
            data: {
              ...current.data,
              connectors: current.data.connectors.map((connector) =>
                connector.id === id ? { ...connector, status: result.data.status } : connector,
              ),
            },
          }
        : current,
    );
    if (id === "connected-apps") refresh();
    // The composer behind this window has its file menu, and the account menu its Connected apps, or loses it at once.
    if (id !== "support-desk") router.refresh();
    return null;
  }

  async function disconnectApp(id: string): Promise<string | null> {
    const problem = await disconnect(id);
    if (problem === null) router.refresh();
    return problem;
  }

  async function setChatRetention(months: ChatRetention): Promise<string | null> {
    const result = await setChatRetentionAction(months);
    if (!result.ok) {
      return problemText(result.error);
    }
    markPagesChanged();
    setAdmin((current) =>
      current.status === "ready" ? { status: "ready", data: { ...current.data, chats: result.data } } : current,
    );
    // The line under the chats says the new rule at once.
    router.refresh();
    return null;
  }

  async function changePassword(change: PasswordChange): Promise<string | null> {
    const result = await changePasswordAction(change).catch((error: unknown) => rejectedAction("change_password", error));
    return result.ok ? null : problemText(result.error);
  }

  return (
    <SettingsDialog
      account={mapAccount(identity)}
      admin={
        isAdmin
          ? {
              state: admin,
              onRetry: () => {
                setAdmin({ status: "loading" });
                setAttempt((value) => value + 1);
              },
              onSaveNames: onSaveWorkspace,
              onSetFeature: setFeature,
              onSetChatRetention: setChatRetention,
            }
          : undefined
      }
      initialPanel={initialPanel}
      initialSection={initialSection}
      // The local operator has no account, so no password.
      onChangePassword={identity.email ? changePassword : undefined}
      onClose={onClose}
      onDisconnectApp={disconnectApp}
      onReadOwn={refresh}
      own={own}
    />
  );
}
