"use client";

import { useRef, useState, type FormEvent } from "react";

import { ProblemAlert } from "@/components/auth/problem-alert";
import { Controls, Lockup, Picture } from "@/components/settings/section-parts";
import { useWorkspaceBranding } from "@/components/shell/workspace-branding";
import { parseWorkspaceBranding, type WorkspaceNames } from "@/lib/workspace-branding";
import { Button } from "@/ui/button";
import { Field } from "@/ui/field";

/** The sign-in page with the names as they're typed, over their fields. Save shows once one of them changed. */
export function NamesSection({ onSave }: { onSave: (names: WorkspaceNames) => Promise<string | null> }) {
  const saved = useWorkspaceBranding();
  const [companyName, setCompanyName] = useState(saved.companyName ?? "");
  const [productName, setProductName] = useState(saved.productName);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const company = useRef<HTMLDivElement>(null);

  const parsed = parseWorkspaceBranding({ companyName, productName });
  // A company that has no name yet isn't a mistake until someone types one.
  const changed = parsed.ok
    ? parsed.value.companyName !== saved.companyName || parsed.value.productName !== saved.productName
    : companyName !== (saved.companyName ?? "") || productName !== saved.productName;
  const fieldError = (field: keyof WorkspaceNames) => (!parsed.ok && changed && parsed.field === field ? parsed.message : undefined);
  const app = productName.trim() || saved.productName;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!parsed.ok || !changed || saving) return;
    setSaving(true);
    setError(null);
    const { value } = parsed;
    try {
      const failed = await onSave(value);
      setError(failed);
      if (failed === null) {
        // As they were saved: trimmed. What was typed since then stays, with Save.
        setCompanyName((typed) => (typed === companyName ? value.companyName : typed));
        setProductName((typed) => (typed === productName ? value.productName : typed));
        // Save goes with its focus. Someone who's moved on to a field or another button keeps their place.
        if (!document.activeElement?.matches("input, button:enabled")) company.current?.querySelector("input")?.focus();
      }
    } catch (rejected) {
      console.error("workspace_names_save_rejected", rejected);
      setError("Couldn't save the names. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Picture decorative>
        <div className="ub-set-card ub-set-sign-in">
          <Lockup name={app} />
          <p>Sign in to {companyName.trim() || app}</p>
          <i />
          <i />
          <b>Sign in</b>
        </div>
      </Picture>
      <Controls>
        <form className="flex flex-col gap-3.5" noValidate onSubmit={(event) => void onSubmit(event)}>
          <div ref={company}>
            <Field
              autoComplete="off"
              error={fieldError("companyName")}
              label="Company"
              name="companyName"
              onChange={(event) => setCompanyName(event.target.value)}
              placeholder="Your company's name"
              value={companyName}
            />
          </div>
          <Field
            autoComplete="off"
            error={fieldError("productName")}
            label="App name"
            name="productName"
            onChange={(event) => setProductName(event.target.value)}
            value={productName}
          />
          {error ? <ProblemAlert>{error}</ProblemAlert> : null}
          {changed ? (
            <div className="status-rise flex justify-end">
              <Button disabled={!parsed.ok || saving} size={32} touch type="submit" variant="primary">
                {saving ? "Saving" : "Save names"}
              </Button>
            </div>
          ) : null}
        </form>
      </Controls>
    </>
  );
}
