"use client";

import { useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";

import { InlineAlert } from "./inline-alert";

/** A part of a page that couldn't load. Retry asks the server for the page's data again and keeps the rest on screen. */
export function RetryAlert({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [retrying, startRetry] = useTransition();
  return (
    <InlineAlert action={{ label: retrying ? "Retrying" : "Retry", onClick: () => startRetry(() => router.refresh()) }}>
      {children}
    </InlineAlert>
  );
}
