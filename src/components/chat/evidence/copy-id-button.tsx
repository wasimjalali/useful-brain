"use client";

import { useEffect, useState } from "react";

import { CheckIcon, CopyIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";

/**
 * Copies an id (a chunk's, a document's) and says Copied or Copy failed beside its glyph for a moment. The base
 * ghost Button, shrunk to the glyph, with a 32px hit area around it.
 */
export function CopyIdButton({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") {
      return;
    }
    const timer = window.setTimeout(() => setState("idle"), 1500);
    return () => window.clearTimeout(timer);
  }, [state]);
  function copy() {
    try {
      const write = navigator.clipboard?.writeText(value);
      if (!write) {
        setState("failed");
        return;
      }
      write.then(
        () => setState("copied"),
        () => setState("failed"),
      );
    } catch {
      setState("failed");
    }
  }
  return (
    <Button
      aria-label={label}
      className="ub-press-glyph relative h-auto gap-1 rounded-xs p-0.5 font-normal text-muted-foreground duration-[120ms] before:absolute before:-inset-2 before:content-[''] hover:bg-hover hover:text-foreground"
      onClick={copy}
      variant="ghost"
    >
      {state === "copied" ? <span className="text-[11px]">Copied</span> : null}
      {state === "failed" ? <span className="text-[11px]">Copy failed</span> : null}
      {state === "copied" ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
    </Button>
  );
}
