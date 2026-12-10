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

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function InviteDialog({
  state,
  departments,
  onSubmit,
  onClose,
}: {
  state: InviteState;
  departments: string[];
  onSubmit: (input: InviteInput) => void;
  onClose: () => void;
}) {
  const [email, setEmail] = useState("");
  const [department, setDepartment] = useState(departments[0] ?? "");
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
    onSubmit({ email: trimmed, department });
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
        <DialogTitle className="flex-1 text-lg leading-6 font-semibold tracking-[-0.01em]">Invite people</DialogTitle>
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
          <p className="text-xs leading-4 text-muted-foreground">{state.expiresLabel}</p>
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
          <BaseField className="gap-1.5">
            <FieldLabel className="text-xs leading-4 font-medium text-muted-foreground" htmlFor="invite-department">
              Department
            </FieldLabel>
            <Select
              id="invite-department"
              onChange={setDepartment}
              options={departments.map((name) => ({ label: name, value: name }))}
              value={department}
            />
          </BaseField>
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
