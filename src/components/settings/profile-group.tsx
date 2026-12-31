"use client";

import { useState, type FormEvent } from "react";

import { LogOutIcon } from "@/components/icons";
import { EditableRow, FormEnd, usePanelFocus } from "@/components/settings/connector-parts";
import { SettingsGroup, SettingsRow } from "@/components/settings/settings-rows";
import { MIN_PASSWORD_LENGTH, PASSWORD_HINT, PASSWORD_TOO_SHORT } from "@/lib/auth/password-rules";
import type { PasswordChange, SettingsAccount } from "@/lib/contracts/settings-view";
import { initials } from "@/lib/format";
import { Button } from "@/ui/button";
import { PasswordField } from "@/ui/field";

const CHANGE = "Change password";
const CHANGED = "Password changed. Your other devices are signed out.";

/** Resolves to what went wrong, or null once the password is changed. */
export type ChangePassword = (change: PasswordChange) => Promise<string | null>;

function PasswordForm({ email, onSave, onCancel }: { email: string; onSave: ChangePassword; onCancel: () => void }) {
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
    <form className="flex flex-col gap-3" noValidate onSubmit={(event) => void onSubmit(event)}>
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
        Any apps you connected stay connected. You can disconnect them under Your connected apps, further down.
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

/** Who they are and how they sign in. An account with no password (the local operator) has no Password row. */
export function ProfileGroup({
  account,
  onChangePassword,
  onSignOut,
}: {
  account: SettingsAccount;
  onChangePassword?: ChangePassword;
  onSignOut: () => void;
}) {
  const [password, setPassword] = useState<"still" | "editing" | "changed">("still");
  const { root, focusNext } = usePanelFocus(false, null);
  const name = account.name || account.email;

  function close(next: "still" | "changed") {
    focusNext(CHANGE);
    setPassword(next);
  }

  return (
    <section ref={root}>
      {/* Here from the start, so a screen reader hears it fill. */}
      <span className="sr-only" role="status">
        {password === "changed" ? CHANGED : ""}
      </span>
      <SettingsGroup label="Profile">
        <SettingsRow
          description={account.name && account.name !== account.email ? account.email : undefined}
          media={
            <span
              aria-hidden="true"
              className="grid size-10 place-items-center rounded-full bg-fill text-sm leading-5 font-semibold text-foreground-3"
            >
              {initials(name)}
            </span>
          }
          title={<span className="break-words text-base leading-5 font-semibold">{name}</span>}
        >
          <Button icon={<LogOutIcon className="size-4" />} onClick={onSignOut} size={32} variant="secondary">
            Sign out
          </Button>
        </SettingsRow>
        {onChangePassword ? (
          <EditableRow
            buttonLabel={CHANGE}
            editing={password === "editing"}
            editLabel={CHANGE}
            onEdit={() => setPassword("editing")}
            title="Password"
            value={
              password === "changed" ? (
                CHANGED
              ) : (
                "Changing it signs you out on your other devices."
              )
            }
          >
            <PasswordForm
              email={account.email}
              onCancel={() => close("still")}
              onSave={async (change) => {
                const problem = await onChangePassword(change);
                if (problem === null) close("changed");
                return problem;
              }}
            />
          </EditableRow>
        ) : null}
      </SettingsGroup>
    </section>
  );
}
