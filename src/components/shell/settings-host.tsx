"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import type { WorkspaceIdentity } from "@/app/actions";
import { changePasswordAction, loadAdminSettingsAction, setChatFilesAction, setChatRetentionAction, setConnectedAppsAction, setSupportDeskAction, type AdminSettingsData } from "@/app/settings-actions";
import { problemText } from "@/components/auth/sign-in-again";
import { ConnectedApps } from "@/components/settings/connected-apps";
import { mapAccount } from "@/components/settings/settings-mapper";
import { SETTINGS_WINDOW, SettingsDialog } from "@/components/settings/settings-dialog";
import { rejectedAction, type ActionResult } from "@/lib/rag/app-errors";
import type { ChatRetention } from "@/lib/contracts/chat-retention";
import type { ConnectorPanel, PasswordChange, SettingsConnector, SettingsSection } from "@/lib/contracts/settings-view";
import type { WorkspaceNames } from "@/lib/workspace-branding";
import { Button } from "@/ui/button";
import { Dialog } from "@/ui/dialog";

import { markPagesChanged } from "./page-freshness";
import { signOut } from "./sign-out";

type AdminState =
  | { status: "loading" }
  | { status: "ready"; data: AdminSettingsData }
  | { status: "error"; message: string; retryable: boolean };

/**
 * The settings dialog, opened by `?settings=1` on any page. It opens at once at its full size; an admin's sections
 * fill in place when their data arrives, or show the error with Retry.
 */
export function SettingsHost({
  beforeSignOut,
  identity,
  initialPanel,
  initialSection,
  onClose,
  onSaveWorkspace,
  onSignOutFailed,
}: {
  /** Finishes what still needs the session. */
  beforeSignOut: () => Promise<void>;
  identity: WorkspaceIdentity | null;
  /** The connector it opens on, in Connectors. It comes before `initialSection`. */
  initialPanel?: ConnectorPanel;
  /** The section it opens on, General when left out. `connected-apps` is Account, scrolled to the person's own. */
  initialSection?: SettingsSection | "connected-apps";
  onClose: () => void;
  /** The sign-out call itself failed (offline, a deploy), so the session is still open. */
  onSignOutFailed: () => void;
  onSaveWorkspace: (names: WorkspaceNames) => Promise<string | null>;
}) {
  const router = useRouter();
  const isAdmin = identity?.isAdmin === true;
  const [admin, setAdmin] = useState<AdminState>({ status: "loading" });
  // Bumped by Retry to read the admin data again.
  const [attempt, setAttempt] = useState(0);
  // Only once: coming back to Account later keeps the place it was left at.
  const appsShown = useRef(initialSection !== "connected-apps");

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

  const data = admin.status === "ready" ? admin.data : null;

  // Turns a connector off or on, then shows Brain's answer on its row.
  async function setConnector(
    id: SettingsConnector["id"],
    change: Promise<ActionResult<{ status: SettingsConnector["status"] }>>,
  ): Promise<string | null> {
    const result = await change;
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
    return null;
  }

  async function setConnectedApps(status: "active" | "revoked"): Promise<string | null> {
    const problem = await setConnector("connected-apps", setConnectedAppsAction(status));
    // The account menu has Connected apps, or loses it, at once.
    if (!problem) router.refresh();
    return problem;
  }

  async function setChatFiles(status: "active" | "revoked"): Promise<string | null> {
    const problem = await setConnector("chat-files", setChatFilesAction(status));
    // The chat behind this window has the plus button's menu, or loses it, at once.
    if (!problem) router.refresh();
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
      account={mapAccount(identity, data?.totalDocuments)}
      adminError={admin.status === "error" ? admin.message : undefined}
      adminLoading={isAdmin && admin.status === "loading"}
      chats={data?.chats}
      config={data?.config}
      connectedApps={
        <ConnectedApps
          onDisconnected={() => router.refresh()}
          ref={(node) => {
            if (!node || appsShown.current) return;
            appsShown.current = true;
            node.scrollIntoView({ block: "start" });
          }}
        />
      }
      connectors={data?.connectors}
      initialPanel={initialPanel}
      initialSection={initialSection === "connected-apps" ? "account" : initialSection}
      isAdmin={isAdmin}
      // The local operator has no account, so no password.
      onChangePassword={identity.email ? changePassword : undefined}
      onClose={onClose}
      onRetryAdmin={
        admin.status === "error" && admin.retryable
          ? () => {
              setAdmin({ status: "loading" });
              setAttempt((value) => value + 1);
            }
          : undefined
      }
      onSaveWorkspace={isAdmin ? onSaveWorkspace : undefined}
      onSetChatFiles={isAdmin ? setChatFiles : undefined}
      onSetChatRetention={isAdmin ? setChatRetention : undefined}
      onSetConnectedApps={isAdmin ? setConnectedApps : undefined}
      onSetSupportDesk={isAdmin ? (status) => setConnector("support-desk", setSupportDeskAction(status)) : undefined}
      onSignOut={() => void signOut(beforeSignOut, onSignOutFailed)}
    />
  );
}
