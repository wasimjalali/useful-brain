"use client";

import dynamic from "next/dynamic";

// Search and Settings mount only while open, so their code stays out of the first load and, with ssr: false, out of
// the server bundle. The prefetch calls fetch the same chunk early (on hover or focus of a control that opens one) so
// the first open is still instant; a failed chunk load surfaces when the overlay renders, inside its OverlayBoundary.
export const SearchHost = dynamic(
  () => import("@/components/search/search-host").then((mod) => mod.SearchHost),
  { ssr: false },
);

export const SettingsHost = dynamic(() => import("./settings-host").then((mod) => mod.SettingsHost), {
  ssr: false,
});

export function prefetchSearch() {
  void import("@/components/search/search-host");
}

export function prefetchSettings() {
  void import("./settings-host");
}
