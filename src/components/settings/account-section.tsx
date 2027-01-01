"use client";

import { useEffect, useRef, useState } from "react";

import { ProblemAlert } from "@/components/auth/problem-alert";
import { usePanelFocus } from "@/components/settings/connector-parts";
import type { OwnSettings } from "@/components/settings/own-settings";
import { PasswordForm, type ChangePassword } from "@/components/settings/password-form";
import { Controls, PendingPicture, Picture } from "@/components/settings/section-parts";
import type { SettingsAccount } from "@/lib/contracts/settings-view";
import { initials } from "@/lib/format";
import { Button } from "@/ui/button";

const CHANGE = "Change password";
const CHANGED = "Password changed. Your other devices are signed out.";

/** Today's questions, out of the most one person can ask. */
function Questions({ asked, limit }: { asked: number; limit: number }) {
  return (
    <div className="ub-set-card ub-set-ring">
      <svg aria-hidden="true" viewBox="0 0 120 120">
        <circle cx="60" cy="60" r="52" />
        {/* Round ends would draw a dot for nothing. */}
        {asked > 0 ? <circle cx="60" cy="60" pathLength="100" r="52" strokeDasharray={`${(asked / limit) * 100} 100`} /> : null}
      </svg>
      <p>
        <span className="sr-only">Questions you asked: </span>
        <b>{asked}</b> <small>of {limit} today</small>
      </p>
    </div>
  );
}

function Count({ n, one, many }: { n: number; one: string; many: string }) {
  return (
    <p className="ub-set-card ub-set-count">
      <b>{n}</b> <small>{n === 1 ? one : many}</small>
    </p>
  );
}

/** What the person used and has, over who they are and their password. An account with no password can't change it. */
export function AccountSection({
  account,
  own,
  onRetry,
  onChangePassword,
}: {
  account: SettingsAccount;
  own: OwnSettings;
  onRetry: () => void;
  onChangePassword?: ChangePassword;
}) {
  const [password, setPassword] = useState<"still" | "editing" | "changed">("still");
  const { root, focusNext } = usePanelFocus(false, null);
  const form = useRef<HTMLDivElement>(null);
  const name = account.name || account.email;
  useEffect(() => {
    if (password === "editing") form.current?.querySelector("input")?.focus();
  }, [password]);

  function close(next: "still" | "changed") {
    focusNext(CHANGE);
    setPassword(next);
  }

  return (
    <section ref={root}>
      {own.status === "loading" ? (
        <PendingPicture />
      ) : (
        <Picture>
          <div className="ub-set-own">
            {own.status === "ready" && own.questions ? <Questions {...own.questions} /> : null}
            <div className="ub-set-counts">
              <Count many="documents you can read" n={account.readableDocuments} one="document you can read" />
              {own.status === "ready" && own.access ? <Count many="connected apps" n={own.access.apps.length} one="connected app" /> : null}
            </div>
          </div>
        </Picture>
      )}
      <Controls>
        {own.status === "error" ? <ProblemAlert action={{ label: "Retry", onClick: onRetry }}>{own.message}</ProblemAlert> : null}
        <div className="flex flex-wrap items-center gap-3">
          <span aria-hidden="true" className="ub-set-avatar">
            {initials(name)}
          </span>
          {/* Each on its own line, a long one cut with an ellipsis. A screen reader reads it whole. */}
          <div className="min-w-32 flex-1 *:truncate">
            <p className="font-semibold">{name}</p>
            {account.email === name ? null : <p className="text-muted-foreground">{account.email}</p>}
            <p className="text-muted-foreground">{account.role}</p>
          </div>
          {onChangePassword && password !== "editing" ? (
            <Button data-focus-key={CHANGE} onClick={() => setPassword("editing")} size={32} touch>
              {CHANGE}
            </Button>
          ) : null}
        </div>
        {/* Here from the start, so a screen reader hears it fill. */}
        <p className="text-muted-foreground empty:hidden" role="status">
          {password === "changed" ? CHANGED : ""}
        </p>
        {onChangePassword && password === "editing" ? (
          <div className="status-rise" ref={form}>
            <PasswordForm
              email={account.email}
              onCancel={() => close("still")}
              onSave={async (change) => {
                const problem = await onChangePassword(change);
                if (problem === null) close("changed");
                return problem;
              }}
            />
          </div>
        ) : null}
      </Controls>
    </section>
  );
}
