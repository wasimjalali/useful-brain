"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { ConfirmDialog } from "@/components/admin/sources/confirm-dialog";
import { ProblemAlert } from "@/components/auth/problem-alert";
import { AppMark, ConnectorLogo } from "@/components/connector-logo";
import { ArrowUpIcon, FileTextIcon, LifeBuoyIcon, PlusIcon } from "@/components/icons";
import { Controls, Picture, Row, Rows } from "@/components/settings/section-parts";
import { connectorsIn } from "@/components/settings/settings-mapper";
import { CompanyName } from "@/components/shell/workspace-branding";
import { Switch } from "@/components/ui/switch";
import type { SettingsConnector } from "@/lib/contracts/settings-view";

export type FeatureId = Extract<SettingsConnector["id"], "chat-files" | "connected-apps" | "support-desk">;

/** Turns one on or off for everyone and resolves to what went wrong, or null once its switch shows the change. */
export type SetFeature = (id: FeatureId, status: "active" | "revoked") => Promise<string | null>;

type Copy = {
  id: FeatureId;
  title: string;
  note: string;
  /** What being off means, where that isn't plain. */
  offNote?: string;
  /** What turning it off asks first. */
  confirm: { title: string; body: string; label: string };
  failed: string;
};

const FEATURES: Copy[] = [
  {
    id: "chat-files",
    title: "Add files to a chat",
    note: "Only they can see them",
    confirm: {
      title: "Turn off files in chats?",
      body: "Nobody can add a file, and files already added aren't read any more. Answers already given stay in their chats.",
      label: "Turn off files",
    },
    failed: "Couldn't change files in chats. Try again.",
  },
  {
    id: "connected-apps",
    title: "Use Claude and ChatGPT",
    // Said where it's turned on for everyone: it's the one switch that lets document text leave.
    note: "With their own account. The text of documents they open goes to that app's company.",
    confirm: {
      title: "Turn off Claude and ChatGPT?",
      body: "Every connected app loses access at once. If you turn it on again later, people have to connect their apps again.",
      label: "Turn off access",
    },
    failed: "Couldn't change Claude and ChatGPT. Try again.",
  },
  {
    id: "support-desk",
    title: "Send support tickets",
    note: "After they approve each one",
    offNote: "Approving a ticket turns it down while this is off.",
    // What off really does: approvals and resumes through a revoked connector are refused in the same transaction as
    // the ticket write (`CONNECTOR_ACTIVE`). The agent still proposes tickets; approving one turns it down.
    confirm: {
      title: "Turn off support tickets?",
      body: "Useful Brain stops creating tickets. Approving a ticket, new or already waiting, turns it down instead. Tickets already created stay. Turning this on later doesn't bring back tickets turned down meanwhile.",
      label: "Turn off tickets",
    },
    failed: "Couldn't change support tickets. Try again.",
  },
];

const isOn = ({ status }: SettingsConnector) => status === "on" || status === "connected";

/** False where this install can't run it, so there's nothing to switch. */
const isWired = ({ status }: SettingsConnector) => status !== "not_connected";

/** "All on" or "1 of 3", for the sidebar. Null with nothing to switch, as in the demo. */
export function featuresWord(connectors: SettingsConnector[]): string | null {
  const features = connectorsIn("features", connectors).filter(isWired);
  if (features.length === 0) return null;
  const on = features.filter(isOn).length;
  return on === features.length ? "All on" : `${on} of ${features.length}`;
}

/** Fades while its switch is off. Not there at all where there's no switch (`on` is null). */
function Part({ on, className = "", children }: { on: boolean | null; className?: string; children: ReactNode }) {
  return on === null ? null : (
    <span className={`ub-set-fades ${className}`} data-off={!on}>
      {children}
    </span>
  );
}

/** The composer with the parts that are on for everyone, over their switches. One this install can't run has none. */
export function FeaturesSection({ connectors, onSet }: { connectors: SettingsConnector[]; onSet?: SetFeature }) {
  const [problem, setProblem] = useState<string | null>(null);
  const notes = useId();
  const on = (id: FeatureId) => {
    const connector = connectors.find((row) => row.id === id);
    return connector && isWired(connector) ? isOn(connector) : null;
  };
  return (
    <>
      <Picture decorative>
        <div className="ub-set-composer">
          <Part className="ub-set-file" on={on("chat-files")}>
            <FileTextIcon />
            Contract.pdf
            <small>Only you can see it</small>
          </Part>
          <p className="ub-set-card ub-set-ask">
            <Part on={on("chat-files")}>
              <PlusIcon />
            </Part>
            <span>
              Ask <CompanyName /> anything
            </span>
            <b>
              <ArrowUpIcon />
            </b>
          </p>
          <div className="ub-set-chips">
            <Part on={on("connected-apps")}>
              <AppMark id="claude" />
              Claude
            </Part>
            <Part on={on("connected-apps")}>
              <AppMark id="chatgpt" />
              ChatGPT
            </Part>
            <Part on={on("support-desk")}>
              <LifeBuoyIcon />
              New ticket
            </Part>
          </div>
        </div>
      </Picture>
      <Controls>
        <Rows>
          {FEATURES.flatMap((copy) => {
            const connector = connectors.find(({ id }) => id === copy.id);
            if (!connector) return [];
            const wired = isWired(connector);
            const noteId = `${notes}-${copy.id}`;
            return (
              <Row
                key={copy.id}
                note={!wired ? "Not set up here" : (!isOn(connector) && copy.offNote) || copy.note}
                noteId={noteId}
                tile={<ConnectorLogo id={copy.id} />}
                title={copy.title}
              >
                {onSet && wired ? <FeatureSwitch copy={copy} noteId={noteId} on={isOn(connector)} onProblem={setProblem} onSet={onSet} /> : null}
              </Row>
            );
          })}
        </Rows>
        {problem ? <ProblemAlert>{problem}</ProblemAlert> : null}
      </Controls>
    </>
  );
}

/** On at once; off asks first and says what it does. */
function FeatureSwitch({
  copy,
  noteId,
  on,
  onSet,
  onProblem,
}: {
  copy: Copy;
  /** The row's note, read out with the switch: one of them says that document text leaves. */
  noteId: string;
  on: boolean;
  onSet: SetFeature;
  /** What went wrong, or null as a change starts. */
  onProblem: (problem: string | null) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const control = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);

  // The switch is disabled while a change runs, which drops keyboard focus; it gets it back once the change ends.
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
      onProblem(await onSet(copy.id, next));
    } catch (rejected) {
      console.error("feature_change_rejected", copy.id, rejected);
      onProblem(copy.failed);
    } finally {
      setBusy(false);
      // Closed either way: a failure's message shows under the rows, which the confirm would cover.
      setConfirming(false);
    }
  }

  return (
    <>
      <Switch
        aria-describedby={noteId}
        aria-label={copy.title}
        checked={on}
        // 44px tall for a finger, without changing how it looks.
        className="max-md:after:absolute max-md:after:-inset-x-1 max-md:after:-inset-y-3 pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1 pointer-coarse:after:-inset-y-3"
        disabled={busy}
        onCheckedChange={() => (on ? setConfirming(true) : void change("active"))}
        ref={control}
      />
      {confirming ? (
        <ConfirmDialog
          body={copy.confirm.body}
          busy={busy}
          confirmLabel={copy.confirm.label}
          onCancel={() => setConfirming(false)}
          onConfirm={() => void change("revoked")}
          title={copy.confirm.title}
        />
      ) : null}
    </>
  );
}
