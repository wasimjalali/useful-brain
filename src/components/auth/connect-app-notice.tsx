import { AuthStage } from "@/components/auth/auth-stage";
import type { WorkspaceBranding } from "@/lib/workspace-branding";

export type ConnectProblem = "invalid" | "off" | "unavailable";

const NOTICES: Record<ConnectProblem, { title: string; next: string }> = {
  invalid: { title: "This connection request isn't valid", next: "Go back to the app and connect it again." },
  off: { title: "Connecting apps is turned off", next: "Ask your admin to turn on Claude and ChatGPT in Settings." },
  unavailable: { title: "We couldn't check this request", next: "Reload the page in a moment." },
};

/** Stands in for the consent page. It never sends the person on to an address from the request. */
export function ConnectAppNotice({ branding, problem }: { branding: WorkspaceBranding; problem: ConnectProblem }) {
  const { title, next } = NOTICES[problem];
  return (
    <AuthStage branding={branding}>
      <div className="flex flex-col gap-1.5">
        <h1 className="text-2xl font-semibold leading-8 tracking-[-0.02em] text-foreground">{title}</h1>
        <p className="text-[15px] leading-6 text-foreground-3">{next}</p>
      </div>
    </AuthStage>
  );
}
