import type { ReactNode } from "react";

import { ProofStage } from "@/components/auth/proof-stage";
import { UsefulBrainLogo } from "@/components/useful-brain-logo";
import type { WorkspaceBranding } from "@/lib/workspace-branding";

/** The invite and reset pages' frame: logo, a narrow column and company name beside the proof stage. */
export function AuthStage({ branding, children }: { branding: WorkspaceBranding; children: ReactNode }) {
  return (
    <main className="flex min-h-full flex-1 bg-background">
      <div className="flex w-full shrink-0 flex-col px-6 pb-8 pt-9 sm:px-[72px] lg:w-[560px]">
        <UsefulBrainLogo name={branding.productName} />
        <div className="flex max-w-[376px] flex-1 flex-col justify-center gap-7 py-10">{children}</div>
        <p className="text-xs leading-4 text-muted-foreground">{branding.companyName}</p>
      </div>
      <ProofStage sample={branding.sample} />
    </main>
  );
}
