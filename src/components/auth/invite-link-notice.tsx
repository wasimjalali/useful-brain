import { AuthStage } from "@/components/auth/auth-stage";
import type { InviteLinkState } from "@/lib/auth/invite-link";
import { RATE_LIMITED_MESSAGE } from "@/lib/auth/sign-in-guard";
import type { WorkspaceBranding } from "@/lib/workspace-branding";

const NOTICES: Record<Exclude<InviteLinkState, "open">, { title: string; next: string }> = {
  dead: { title: "This invite link is no longer valid", next: "Ask your admin for a new one." },
  limited: { title: "We couldn't check this invite link", next: RATE_LIMITED_MESSAGE },
  unavailable: { title: "We couldn't check this invite link", next: "Reload the page in a moment." },
};

/** Stands in for the form when there's nothing to fill in yet. */
export function InviteLinkNotice({
  branding,
  state,
}: {
  branding: WorkspaceBranding;
  state: Exclude<InviteLinkState, "open">;
}) {
  const { title, next } = NOTICES[state];
  return (
    <AuthStage branding={branding}>
      <div className="flex flex-col gap-1.5">
        <h1 className="text-2xl font-semibold leading-8 tracking-[-0.02em] text-foreground">{title}</h1>
        <p className="text-[15px] leading-6 text-foreground-3">{next}</p>
      </div>
    </AuthStage>
  );
}
