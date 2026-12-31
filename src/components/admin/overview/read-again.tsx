"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

export const READ_AGAIN_MS = 15_000;

/** Reads the page again while a sync or a draft's checks run, also behind Settings or after it closed. Not in a hidden tab. */
export function ReadAgain() {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, READ_AGAIN_MS);
    return () => clearInterval(timer);
  }, [router]);
  return null;
}
