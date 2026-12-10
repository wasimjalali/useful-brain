"use client";

// From AI Elements (github.com/vercel/ai-elements), packages/elements/src/suggestion.tsx at ai-elements@1.9.1
// (commit ca8be600bfd01b3131f9bf6134b51602a71f4374). Copyright 2023 Vercel, Inc. Apache-2.0: see LICENSE beside
// this file. Restyled for ui-base per decision 0004: cn from @/lib/utils, ui-base's Button.
// Kept: Suggestions and Suggestion. Changes from upstream:
// - Suggestions is a plain list, not a horizontal ScrollArea of pills: the app's starter questions stack as rows.
//   The caller lays it out.
// - Suggestions is a list and each Suggestion a list item, so a screen reader counts the questions.

import type { ComponentProps } from "react";
import { useCallback } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type SuggestionsProps = ComponentProps<"div">;

export const Suggestions = ({ className, children, ...props }: SuggestionsProps) => (
  <div className={cn("flex flex-col", className)} role="list" {...props}>
    {children}
  </div>
);

export type SuggestionProps = Omit<ComponentProps<typeof Button>, "onClick"> & {
  suggestion: string;
  onClick?: (suggestion: string) => void;
};

export const Suggestion = ({
  suggestion,
  onClick,
  className,
  variant = "outline",
  size = "sm",
  children,
  ...props
}: SuggestionProps) => {
  const handleClick = useCallback(() => {
    onClick?.(suggestion);
  }, [onClick, suggestion]);

  return (
    <div role="listitem">
      <Button
        className={cn("cursor-pointer rounded-full px-4", className)}
        onClick={handleClick}
        size={size}
        type="button"
        variant={variant}
        {...props}
      >
        {children || suggestion}
      </Button>
    </div>
  );
};
