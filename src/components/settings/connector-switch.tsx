"use client";

import { useEffect, useRef, useState } from "react";

import { ConfirmDialog } from "@/components/admin/sources/confirm-dialog";
import { Switch } from "@/components/ui/switch";
import type { SettingsConnector } from "@/lib/contracts/settings-view";
import { Button } from "@/ui/button";

// What revoking really does: approvals and resumes through a revoked connector are refused in the same transaction
// as the ticket write (`CONNECTOR_ACTIVE`). The agent still proposes tickets; approving one turns it down.
const REVOKE_BODY =
  "Useful Brain stops creating tickets. Approving a ticket, new or already waiting, turns it down instead. Tickets already created stay. Restoring it later doesn't bring back tickets turned down meanwhile.";

/** What turning each one off asks first. */
const COPY = {
  "support-desk": {
    confirmTitle: "Revoke Support desk?",
    confirmBody: REVOKE_BODY,
    confirmLabel: "Revoke Support desk",
    failed: "Couldn't change Support desk. Try again.",
  },
  "chat-files": {
    confirmTitle: "Turn off files in chats?",
    confirmBody: "Nobody can add a file, and files already added aren't read any more. Answers already given stay in their chats.",
    confirmLabel: "Turn off files",
    failed: "Couldn't change files in chats. Try again.",
  },
  "connected-apps": {
    confirmTitle: "Turn off Claude and ChatGPT?",
    confirmBody: "Every connected app loses access at once. If you turn it on again later, people have to connect their apps again.",
    confirmLabel: "Turn off access",
    failed: "Couldn't change Claude and ChatGPT. Try again.",
  },
} as const;

export type SetConnector = (status: "active" | "revoked") => Promise<string | null>;

/**
 * What an admin turns off and on from its row: a switch for a feature, Revoke or Restore for Support desk. Off asks
 * first and says what it does. It's one control through a change, so focus has somewhere to return.
 */
export function ConnectorSwitch({
  id,
  name,
  status,
  onSet,
  onProblem,
}: {
  id: keyof typeof COPY;
  name: string;
  status: SettingsConnector["status"];
  onSet: SetConnector;
  /** What went wrong, or null as a change starts. */
  onProblem: (problem: string | null) => void;
}) {
  const copy = COPY[id];
  const on = status === "on" || status === "connected";
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const control = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);

  // The control is disabled while a change runs, which drops keyboard focus; it gets it back once the change ends.
  useEffect(() => {
    if (busy || !refocus.current) return;
    refocus.current = false;
    control.current?.focus();
  }, [busy]);

  async function change(next: "active" | "revoked") {
    if (busy) return;
    refocus.current = true;
    setBusy(true);
    onProblem(null);
    try {
      onProblem(await onSet(next));
    } catch (rejected) {
      console.error("connector_change_rejected", id, rejected);
      onProblem(copy.failed);
    } finally {
      setBusy(false);
      // Closed either way: a failure's message shows under the list, which the confirm would cover.
      setConfirming(false);
    }
  }

  const press = () => (on ? setConfirming(true) : void change("active"));
  return (
    <>
      {id === "support-desk" ? (
        <Button disabled={busy} onClick={press} ref={control} size={32}>
          {on ? "Revoke" : busy ? "Restoring" : "Restore"}
        </Button>
      ) : (
        <Switch
          aria-label={name}
          checked={on}
          // 44px tall for a finger, without changing how it looks.
          className="max-md:after:absolute max-md:after:-inset-x-1 max-md:after:-inset-y-3 pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1 pointer-coarse:after:-inset-y-3"
          disabled={busy}
          onCheckedChange={press}
          ref={control}
        />
      )}
      {confirming ? (
        <ConfirmDialog
          body={copy.confirmBody}
          busy={busy}
          confirmLabel={copy.confirmLabel}
          onCancel={() => setConfirming(false)}
          onConfirm={() => void change("revoked")}
          title={copy.confirmTitle}
        />
      ) : null}
    </>
  );
}
