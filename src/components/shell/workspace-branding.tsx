"use client";

import { createContext, useContext, type ReactNode } from "react";

import { DEFAULT_WORKSPACE_BRANDING, type WorkspaceBranding } from "@/lib/workspace-branding";

// The shell provides the stored names. A part rendered on its own (a unit test, /design-check) reads the defaults,
// which are what the app shows until an admin saves.
const WorkspaceBrandingContext = createContext<WorkspaceBranding>(DEFAULT_WORKSPACE_BRANDING);

export function WorkspaceBrandingProvider({ value, children }: { value: WorkspaceBranding; children: ReactNode }) {
  return <WorkspaceBrandingContext.Provider value={value}>{children}</WorkspaceBrandingContext.Provider>;
}

/** The workspace's company and product name, as an admin last saved them. */
export function useWorkspaceBranding(): WorkspaceBranding {
  return useContext(WorkspaceBrandingContext);
}

/** The company name as text, for a sentence inside a branch where a hook can't be called. */
export function CompanyName() {
  return <>{useWorkspaceBranding().companyName}</>;
}
