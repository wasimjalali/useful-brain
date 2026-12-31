"use client";

import { useState } from "react";

import { XIcon } from "@/components/icons";
import { DialogClose, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button, IconButton } from "@/ui/button";
import { Dialog } from "@/ui/dialog";
import { Field } from "@/ui/field";

export function LinkDialogHeader({ title }: { title: string }) {
  return (
    <DialogHeader className="h-14 flex-row items-center gap-0 pr-3 pl-6 text-left">
      <DialogTitle className="flex-1 text-lg leading-6 font-semibold tracking-[-0.01em]">{title}</DialogTitle>
      <DialogClose asChild>
        <IconButton aria-label="Close">
          <XIcon className="size-4" />
        </IconButton>
      </DialogClose>
    </DialogHeader>
  );
}

/** A single-use link, shown this once, to copy and pass on. */
export function LinkResult({ label, link, note }: { label: string; link: string; note: string }) {
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  }

  return (
    <div className="flex flex-col gap-4 px-6 pb-6">
      <Field
        label={label}
        readOnly
        style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}
        trailing={
          <Button onClick={copyLink} size={32} variant="secondary">
            Copy
          </Button>
        }
        value={link}
      />
      <p className="text-xs leading-4 text-muted-foreground">{note}</p>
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
  );
}

export type ShownLink = { title: string; label: string; link: string; note: string };

/** A link made from a row: a new one for an open invite, or a password reset link. */
export function LinkDialog({ shown, onClose }: { shown: ShownLink; onClose: () => void }) {
  return (
    <Dialog onClose={onClose} top={96} width={480}>
      <LinkDialogHeader title={shown.title} />
      <LinkResult label={shown.label} link={shown.link} note={shown.note} />
    </Dialog>
  );
}
