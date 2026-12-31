"use client";

import { useState, type FormEvent } from "react";

import { ProblemAlert } from "@/components/auth/problem-alert";
import { ConnectorLogo } from "@/components/connector-logo";
import { ConnectorSwitch, type SetConnector } from "@/components/settings/connector-switch";
import { SettingsGroup, SettingsRow } from "@/components/settings/settings-rows";
import { useWorkspaceBranding } from "@/components/shell/workspace-branding";
import type { SettingsConnector } from "@/lib/contracts/settings-view";
import { parseWorkspaceBranding, type WorkspaceNames as Names } from "@/lib/workspace-branding";
import { Button } from "@/ui/button";
import { RowInput } from "@/ui/field";
import { Tip } from "@/ui/tip";

const COMPANY_NAME_NOTE = "Shown on sign-in, invites and chats.";
const PRODUCT_NAME_NOTE = "Shown in the sidebar and on sign-in.";

/** A saved name, cut with an ellipsis past the field's width and shown whole on hover. */
function NameValue({ name }: { name: string }) {
  return (
    <Tip text={name}>
      <span className="block max-w-56 truncate">{name}</span>
    </Tip>
  );
}

/** The workspace names as a member sees them. */
export function WorkspaceNames() {
  const saved = useWorkspaceBranding();
  return (
    <SettingsGroup footer="Only an admin can change these." label="Workspace">
      <SettingsRow description={COMPANY_NAME_NOTE} title="Company name">
        {saved.companyName === null ? "Not set yet" : <NameValue name={saved.companyName} />}
      </SettingsRow>
      <SettingsRow description={PRODUCT_NAME_NOTE} title="Product name">
        <NameValue name={saved.productName} />
      </SettingsRow>
    </SettingsGroup>
  );
}

/** The workspace names as an admin edits them, in the same rows: checked as you type, saved with one button. */
export function WorkspaceForm({ onSave }: { onSave: (names: Names) => Promise<string | null> }) {
  const saved = useWorkspaceBranding();
  const [companyName, setCompanyName] = useState(saved.companyName ?? "");
  const [productName, setProductName] = useState(saved.productName);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsed = parseWorkspaceBranding({ companyName, productName });
  // A company that has no name yet isn't a mistake until someone types one.
  const untouched = saved.companyName === null && companyName === "" && productName === saved.productName;
  const fieldError = (field: keyof Names) => (!parsed.ok && !untouched && parsed.field === field ? parsed.message : undefined);
  const unchanged =
    parsed.ok && parsed.value.companyName === saved.companyName && parsed.value.productName === saved.productName;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!parsed.ok || saving) return;
    setSaving(true);
    setError(null);
    try {
      setError(await onSave(parsed.value));
    } catch (rejected) {
      console.error("workspace_names_save_rejected", rejected);
      setError("Couldn't save the names. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={(event) => void onSubmit(event)}>
      <SettingsGroup label="Names">
        <SettingsRow description={COMPANY_NAME_NOTE} title="Company name">
          <div className="w-56 max-md:w-full">
            <RowInput
              error={fieldError("companyName")}
              label="Company name"
              name="companyName"
              onChange={(event) => setCompanyName(event.target.value)}
              placeholder="Your company's name"
              value={companyName}
            />
          </div>
        </SettingsRow>
        <SettingsRow description={PRODUCT_NAME_NOTE} title="Product name">
          <div className="w-56 max-md:w-full">
            <RowInput
              error={fieldError("productName")}
              label="Product name"
              name="productName"
              onChange={(event) => setProductName(event.target.value)}
              value={productName}
            />
          </div>
        </SettingsRow>
      </SettingsGroup>
      {error ? <ProblemAlert>{error}</ProblemAlert> : null}
      <div className="flex justify-end">
        <Button disabled={!parsed.ok || unchanged || saving} size={32} type="submit" variant="primary">
          {saving ? "Saving" : "Save names"}
        </Button>
      </div>
    </form>
  );
}

/** What an admin turns on for everyone. A feature this deployment can't run has no row. */
export function Features({
  connectors,
  onSetChatFiles,
  onSetConnectedApps,
}: {
  connectors: SettingsConnector[];
  onSetChatFiles?: SetConnector;
  onSetConnectedApps?: SetConnector;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const setters = { "chat-files": onSetChatFiles, "connected-apps": onSetConnectedApps };
  const rows = connectors.flatMap(({ id, name, description, status }) => {
    if (id !== "chat-files" && id !== "connected-apps") return [];
    const onSet = setters[id];
    return (
      <SettingsRow description={description} key={id} media={<ConnectorLogo id={id} />} title={name} wrap>
        {onSet ? <ConnectorSwitch id={id} name={name} onProblem={setProblem} onSet={onSet} status={status} /> : null}
      </SettingsRow>
    );
  });
  return (
    <div className="flex flex-col gap-3">
      <SettingsGroup label="Features">
        {rows.length > 0 ? (
          rows
        ) : (
          <SettingsRow description="This site can't run files in chats, Claude or ChatGPT." title="No optional features" wrap />
        )}
      </SettingsGroup>
      {problem ? <ProblemAlert>{problem}</ProblemAlert> : null}
    </div>
  );
}
