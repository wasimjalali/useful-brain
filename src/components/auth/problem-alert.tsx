"use client";

import type { ComponentProps } from "react";

import { InlineAlert } from "@/ui/inline-alert";

import { SESSION_ENDED, SIGN_IN } from "./sign-in-again";

/** What went wrong with an action, worded by `problemText`: Sign in when the session ended, else the caller's own way on. */
export function ProblemAlert({ children, action }: { children: string; action?: ComponentProps<typeof InlineAlert>["action"] }) {
  return <InlineAlert action={children === SESSION_ENDED ? SIGN_IN : action}>{children}</InlineAlert>;
}
