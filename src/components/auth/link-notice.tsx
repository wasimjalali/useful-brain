import { AuthStage } from "@/components/auth/auth-stage";
import type { LinkKind, LinkState } from "@/lib/auth/one-time-link-state";
import { RATE_LIMITED_MESSAGE } from "@/lib/auth/sign-in-guard";
import type { WorkspaceBranding } from "@/lib/workspace-branding";

const NEXT: Record<Exclude<LinkState, "open">, string> = {
  dead: "Ask your admin for a new one.",
  limited: RATE_LIMITED_MESSAGE,
  unavailable: "Reload the page in a moment.",
};

/** Stands in for the form when there's nothing to fill in yet. */
export function LinkNotice({
  branding,
  kind,
  state,
}: {
  branding: WorkspaceBranding;
  kind: LinkKind;
  state: Exclude<LinkState, "open">;
}) {
  return (
    <AuthStage branding={branding}>
      <div className="flex flex-col gap-1.5">
        <h1 className="text-2xl font-semibold leading-8 tracking-[-0.02em] text-foreground">
          {state === "dead" ? `This ${kind} link is no longer valid` : `We couldn't check this ${kind} link`}
        </h1>
        <p className="text-[15px] leading-6 text-foreground-3">{NEXT[state]}</p>
      </div>
    </AuthStage>
  );
}
