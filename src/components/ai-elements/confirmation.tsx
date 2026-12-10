"use client";

// From AI Elements (github.com/vercel/ai-elements), packages/elements/src/confirmation.tsx at ai-elements@1.9.1
// (commit ca8be600bfd01b3131f9bf6134b51602a71f4374). Copyright 2023 Vercel, Inc. Apache-2.0: see LICENSE beside
// this file. Restyled for ui-base per decision 0004: cn from @/lib/utils, ui-base's Alert and Button.
// Kept: Confirmation, ConfirmationRequest, ConfirmationAccepted, ConfirmationRejected, ConfirmationActions and
// ConfirmationAction. Left out: ConfirmationTitle (the app's card has its own heading). Changes from upstream:
// - The state and approval are local types instead of the `ai` package's ToolUIPart: the app's approvals are asked,
//   answered, then run or turned down. There are no input states, so Confirmation doesn't check for them.
// - ConfirmationAction keeps a caller's className over its own size, as ui-base parts do.

import type { ComponentProps, ReactNode } from "react";
import { createContext, useContext, useMemo } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The AI SDK's tool approval states that the app's approvals go through. */
export type ConfirmationState = "approval-requested" | "approval-responded" | "output-available" | "output-denied";

export type ConfirmationApproval = { id: string; approved?: boolean } | undefined;

interface ConfirmationContextValue {
  approval: ConfirmationApproval;
  state: ConfirmationState;
}

const ConfirmationContext = createContext<ConfirmationContextValue | null>(null);

const useConfirmation = () => {
  const context = useContext(ConfirmationContext);

  if (!context) {
    throw new Error("Confirmation components must be used within Confirmation");
  }

  return context;
};

export type ConfirmationProps = ComponentProps<typeof Alert> & {
  approval?: ConfirmationApproval;
  state: ConfirmationState;
};

export const Confirmation = ({ className, approval, state, ...props }: ConfirmationProps) => {
  const contextValue = useMemo(() => ({ approval, state }), [approval, state]);

  if (!approval) {
    return null;
  }

  return (
    <ConfirmationContext.Provider value={contextValue}>
      <Alert className={cn("flex flex-col gap-2", className)} {...props} />
    </ConfirmationContext.Provider>
  );
};

export interface ConfirmationRequestProps {
  children?: ReactNode;
}

export const ConfirmationRequest = ({ children }: ConfirmationRequestProps) => {
  const { state } = useConfirmation();

  // Only show when approval is requested
  if (state !== "approval-requested") {
    return null;
  }

  return children;
};

export interface ConfirmationAcceptedProps {
  children?: ReactNode;
}

export const ConfirmationAccepted = ({ children }: ConfirmationAcceptedProps) => {
  const { approval, state } = useConfirmation();

  // Only show when approved and in response states
  if (
    !approval?.approved ||
    (state !== "approval-responded" && state !== "output-denied" && state !== "output-available")
  ) {
    return null;
  }

  return children;
};

export interface ConfirmationRejectedProps {
  children?: ReactNode;
}

export const ConfirmationRejected = ({ children }: ConfirmationRejectedProps) => {
  const { approval, state } = useConfirmation();

  // Only show when rejected and in response states
  if (
    approval?.approved !== false ||
    (state !== "approval-responded" && state !== "output-denied" && state !== "output-available")
  ) {
    return null;
  }

  return children;
};

export type ConfirmationActionsProps = ComponentProps<"div">;

export const ConfirmationActions = ({ className, ...props }: ConfirmationActionsProps) => {
  const { state } = useConfirmation();

  // Only show when approval is requested
  if (state !== "approval-requested") {
    return null;
  }

  return <div className={cn("flex items-center justify-end gap-2 self-end", className)} {...props} />;
};

export type ConfirmationActionProps = ComponentProps<typeof Button>;

export const ConfirmationAction = ({ className, ...props }: ConfirmationActionProps) => (
  <Button className={cn("h-8 px-3 text-sm", className)} type="button" {...props} />
);
