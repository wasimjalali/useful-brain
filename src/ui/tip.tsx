"use client";

import type { ReactElement } from "react";

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

/**
 * A hover hint for one element on the base's Radix tooltip, in place of the native `title` attribute: it opens on
 * hover or focus and the text is announced as the element's description while it shows. With no text it renders the
 * child alone. It carries its own provider, so it works in any tree (a test render included).
 */
export function Tip({ children, text }: { children: ReactElement; text: string | null | undefined }) {
  if (!text) return children;
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent className="max-w-sm wrap-anywhere">{text}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
