"use client";

// From AI Elements (github.com/vercel/ai-elements), packages/elements/src/sources.tsx at ai-elements@1.9.1
// (commit ca8be600bfd01b3131f9bf6134b51602a71f4374). Copyright 2023 Vercel, Inc. Apache-2.0: see LICENSE beside
// this file. Restyled for ui-base per decision 0004: cn from @/lib/utils, ui-base's Collapsible.
// Kept: Sources, SourcesContent and Source. Changes from upstream:
// - Sources is open by default and SourcesTrigger is left out: an answer shows its sources as a row of chips, and the
//   evidence inspector holds the detail.
// - SourcesContent has no open and close animation, so the chips don't slide in with every answer.
// - Source is a button, not a link: a source opens its passage in the evidence inspector, not a page.

import type { ComponentProps } from "react";

import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

export type SourcesProps = ComponentProps<typeof Collapsible>;

export const Sources = ({ className, defaultOpen = true, ...props }: SourcesProps) => (
  <Collapsible className={cn("not-prose mb-4 text-xs text-primary", className)} defaultOpen={defaultOpen} {...props} />
);

export type SourcesContentProps = ComponentProps<typeof CollapsibleContent>;

export const SourcesContent = ({ className, ...props }: SourcesContentProps) => (
  <CollapsibleContent className={cn("mt-3 flex w-fit flex-col gap-2 outline-none", className)} {...props} />
);

export type SourceProps = ComponentProps<"button">;

export const Source = ({ className, title, children, type = "button", ...props }: SourceProps) => (
  <button className={cn("flex items-center gap-2", className)} type={type} {...props}>
    {children ?? <span className="block font-medium">{title}</span>}
  </button>
);
