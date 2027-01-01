"use client";

import { useState, type FormEvent } from "react";

import { FormEnd } from "@/components/settings/connector-parts";
import { MIN_PASSWORD_LENGTH, PASSWORD_HINT, PASSWORD_TOO_SHORT } from "@/lib/auth/password-rules";
import type { PasswordChange } from "@/lib/contracts/settings-view";
import { PasswordField } from "@/ui/field";

/** Resolves to what went wrong, or null once the password is changed. */
export type ChangePassword = (change: PasswordChange) => Promise<string | null>;

export function PasswordForm({ email, onSave, onCancel }: { email: string; onSave: ChangePassword; onCancel: () => void }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [tooShort, setTooShort] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setProblem(null);
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setTooShort(true);
      form.querySelector<HTMLInputElement>("input[name=newPassword]")?.focus();
      return;
    }
    setSaving(true);
    const failed = await onSave({ currentPassword, newPassword });
    if (failed === null) return;
    setSaving(false);
    setProblem(failed);
    form.querySelector<HTMLInputElement>("input[name=currentPassword]")?.focus();
  }

  return (
    <form aria-label="Change password" className="flex flex-col gap-3" noValidate onSubmit={(event) => void onSubmit(event)}>
      <PasswordField
        autoComplete="current-password"
        label="Current password"
        name="currentPassword"
        onChange={(event) => setCurrentPassword(event.target.value)}
        value={currentPassword}
      />
      {/* Tells a password manager whose password this is. */}
      <input autoComplete="username" hidden name="username" readOnly type="text" value={email} />
      <PasswordField
        autoComplete="new-password"
        error={tooShort ? PASSWORD_TOO_SHORT : undefined}
        hint={PASSWORD_HINT}
        label="New password"
        name="newPassword"
        onChange={(event) => {
          setTooShort(false);
          setNewPassword(event.target.value);
        }}
        value={newPassword}
      />
      <p className="text-xs leading-4 text-muted-foreground">
        Changing it signs you out on your other devices. Any apps you connected stay connected until you disconnect them.
      </p>
      <FormEnd
        disabled={saving || !currentPassword || !newPassword}
        onCancel={onCancel}
        problem={problem}
        submitLabel={saving ? "Saving" : "Save password"}
      />
    </form>
  );
}
