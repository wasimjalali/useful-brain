"use client";

import { useEffect, useState } from "react";

import { disconnectAppAction, loadConnectedAppsAction } from "@/app/settings-actions";
import { problemText } from "@/components/auth/sign-in-again";
import type { ConnectedAppsResponse } from "@/lib/contracts/connected-apps";

/** What Settings shows a person of their own: their connected apps and today's questions. */
export type OwnSettings =
  | { status: "loading" }
  /** `now`: when it was read, which "Used 2 hours ago" counts from. */
  | ({ status: "ready"; now: number } & ConnectedAppsResponse)
  | { status: "error"; message: string };

export type OwnSettingsHandle = {
  own: OwnSettings;
  /** Reads it again. What's on screen stays until the answer. */
  refresh: () => void;
  /** Ends one app's access and resolves to what went wrong, or null once it's gone. */
  disconnect: (id: string) => Promise<string | null>;
};

export function useOwnSettings(): OwnSettingsHandle {
  const [own, setOwn] = useState<OwnSettings>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const show = (data: ConnectedAppsResponse) => setOwn({ status: "ready", now: Date.now(), ...data });

  useEffect(() => {
    let cancelled = false;
    void loadConnectedAppsAction().then(
      (result) => {
        if (cancelled) return;
        if (result.ok) show(result.data);
        else setOwn({ status: "error", message: problemText(result.error) });
      },
      // The call itself failed (offline, a deploy).
      (error: unknown) => {
        console.error("connected_apps_load_rejected", error);
        if (!cancelled) setOwn({ status: "error", message: "Couldn't load your connected apps. Try again." });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return {
    own,
    refresh: () => setAttempt((value) => value + 1),
    disconnect: async (id) => {
      try {
        const result = await disconnectAppAction(id);
        if (!result.ok) return problemText(result.error);
        show(result.data);
        return null;
      } catch (error) {
        console.error("connected_app_disconnect_rejected", error);
        return "Couldn't disconnect the app. Try again.";
      }
    },
  };
}
