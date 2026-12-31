"use client";

import { useState, type FormEvent } from "react";

import { ProblemAlert } from "@/components/auth/problem-alert";
import { DialogClose, DialogFooter } from "@/components/ui/dialog";
import { Field as BaseField, FieldLabel } from "@/components/ui/field";
import { Button } from "@/ui/button";
import { Dialog } from "@/ui/dialog";
import { Field } from "@/ui/field";
import { Select } from "@/ui/select";
import type { InviteInput, InviteState } from "@/lib/contracts/admin-manage-view";
import type { SelectOption } from "@/ui/select";

import { LinkDialogHeader, LinkResult } from "./link-dialog";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Invite people: email, role and department, then the single-use link. Roles are read roles only: admin is granted
 * after someone joins (D11).
 */
export function InviteDialog({
  state,
  departments,
  roles,
  onSubmit,
  onClose,
}: {
  state: InviteState;
  departments: SelectOption[];
  roles: SelectOption[];
  onSubmit: (input: InviteInput) => void;
  onClose: () => void;
}) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState(roles[0]?.value ?? "");
  const [department, setDepartment] = useState(departments[0]?.value ?? "");
  const [localError, setLocalError] = useState<string | undefined>();

  function submit(event: FormEvent) {
    event.preventDefault();
    const trimmed = email.trim();
    if (!EMAIL_PATTERN.test(trimmed)) {
      setLocalError("Enter a valid email address");
      return;
    }
    setLocalError(undefined);
    onSubmit({ email: trimmed, role, department });
  }

  return (
    <Dialog onClose={onClose} top={96} width={480}>
      <LinkDialogHeader title="Invite people" />

      {state.status === "done" ? (
        <LinkResult label="Invite link" link={state.link} note={state.note} />
      ) : (
        <form className="flex flex-col gap-4 px-6 pb-5" noValidate onSubmit={submit}>
          {state.status === "form" && state.error ? <ProblemAlert>{state.error}</ProblemAlert> : null}
          <Field
            autoComplete="off"
            error={localError ?? (state.status === "form" ? state.fieldErrors?.email : undefined)}
            label="Email"
            onChange={(event) => setEmail(event.target.value)}
            type="email"
            value={email}
          />
          <div className="grid grid-cols-2 gap-3">
            <BaseField className="gap-1.5">
              <FieldLabel className="text-xs leading-4 font-medium text-muted-foreground" htmlFor="invite-role">
                Role
              </FieldLabel>
              <Select id="invite-role" onChange={setRole} options={roles} value={role} />
            </BaseField>
            <BaseField className="gap-1.5">
              <FieldLabel className="text-xs leading-4 font-medium text-muted-foreground" htmlFor="invite-department">
                Department
              </FieldLabel>
              <Select id="invite-department" onChange={setDepartment} options={departments} value={department} />
            </BaseField>
          </div>
          <p className="-mt-1 text-xs leading-4 text-muted-foreground">You can make them an admin once they join.</p>
          <DialogFooter className="pt-2">
            <DialogClose asChild>
              <Button size={36} variant="secondary">
                Cancel
              </Button>
            </DialogClose>
            <Button disabled={state.status === "submitting"} size={36} type="submit" variant="primary">
              Create invite
            </Button>
          </DialogFooter>
        </form>
      )}
    </Dialog>
  );
}
