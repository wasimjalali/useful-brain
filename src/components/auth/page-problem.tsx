"use client";

import { InlineAlert } from "@/ui/inline-alert";
import { RetryAlert } from "@/ui/retry-alert";

import { SESSION_ENDED, SIGN_IN } from "./sign-in-again";

/** A page that couldn't load always offers a way on: Sign in when the session ended, Retry for anything else. */
export function PageProblem({ signedOut, message }: { signedOut: boolean; message: string }) {
  return signedOut ? <InlineAlert action={SIGN_IN}>{SESSION_ENDED}</InlineAlert> : <RetryAlert>{message}</RetryAlert>;
}
