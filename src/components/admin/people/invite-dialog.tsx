"use client";

import { useState, type FormEvent } from "react";

import { XIcon } from "@/components/icons";
import { DialogClose, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field as BaseField, FieldLabel } from "@/components/ui/field";
import { Button, IconButton } from "@/ui/button";
import { Dialog } from "@/ui/dialog";
import { Field } from "@/ui/field";
import { InlineAlert } from "@/ui/inline-alert";
import { Select } from "@/ui/select";
import type { InviteInput, InviteState } from "@/lib/contracts/admin-manage-view";
import type { SelectOption } from "@/ui/select";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Invite people: email, role and department, then the single-use link. Roles are read roles only: admin is granted
 * after someone joins (D11). With `title` it shows a link made elsewhere (a new link for an open invite).
 */
export function InviteDialog({
  state,
  departments,
  roles,
  title = "Invite people",
  onSubmit,
  onClose,
}: {
  state: InviteState;
  departments: SelectOption[];
  roles: SelectOption[];
  title?: string;
  onSubmit: (input: InviteInput) => void;
  onClose: () => void;
}) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState(roles[0]?.value ?? "");
  const [department, setDepartment] = useState(departments[0]?.value ?? "");
  const [localError, setLocalError] = useState<string | undefined>();
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");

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

  async function copyLink(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  }

  return (
    <Dialog onClose={onClose} top={96} width={480}>
      <DialogHeader className="h-14 flex-row items-center gap-0 pr-3 pl-6 text-left">
        <DialogTitle className="flex-1 text-lg leading-6 font-semibold tracking-[-0.01em]">{title}</DialogTitle>
        <DialogClose asChild>
          <IconButton aria-label="Close">
            <XIcon className="size-4" />
          </IconButton>
        </DialogClose>
      </DialogHeader>

      {state.status === "done" ? (
        <div className="flex flex-col gap-4 px-6 pb-6">
          <Field
            label="Invite link"
            readOnly
            style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}
            trailing={
              <Button onClick={() => copyLink(state.link)} size={32} variant="secondary">
                Copy
              </Button>
            }
            value={state.link}
          />
          <p className="text-xs leading-4 text-muted-foreground">
            {state.replaced ? `${state.expiresLabel}. The old link no longer works.` : state.expiresLabel}
          </p>
          <p aria-live="polite" className={`text-xs leading-4 ${copy === "failed" ? "text-destructive" : "text-success"}`}>
            {copy === "copied" ? "Copied" : copy === "failed" ? "Couldn't copy. Select the link and copy it." : ""}
          </p>
          <DialogFooter>
            <DialogClose asChild>
              <Button size={36} variant="secondary">
                Done
              </Button>
            </DialogClose>
          </DialogFooter>
        </div>
      ) : (
        <form className="flex flex-col gap-4 px-6 pb-5" noValidate onSubmit={submit}>
          {state.status === "form" && state.error ? <InlineAlert>{state.error}</InlineAlert> : null}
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
