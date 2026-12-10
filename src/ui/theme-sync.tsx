"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

import { applyTheme, readTheme, useTheme } from "@/lib/theme";

/**
 * Subscribes once at the root so every page follows storage and OS theme changes, and re-applies the theme on
 * navigation, since light-only pages keep the root light.
 */
export function ThemeSync() {
  useTheme();
  const pathname = usePathname();
  useEffect(() => {
    applyTheme(readTheme());
  }, [pathname]);
  return null;
}
