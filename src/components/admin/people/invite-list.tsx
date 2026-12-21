"use client";

import { useState } from "react";

import type { InvitedRowView } from "@/lib/contracts/admin-manage-view";
import { Button } from "@/ui/button";
import { SectionHeader } from "@/ui/section-header";
import { TextTip } from "@/ui/tip";

import type { PeopleRowActions } from "./people-table";

/** Rows before Show more, so a big batch of invites doesn't push the people away. */
const SHOWN = 5;

/** Who was invited and hasn't joined, the invite that runs out first on top, each with its two ways on. */
export function InviteList({
  invites,
  actions,
}: {
  invites: InvitedRowView[];
  actions: Pick<PeopleRowActions, "pending" | "onRenewInvite" | "onRevokeInvite">;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? invites : invites.slice(0, SHOWN);
  return (
    <section aria-label="Waiting to join" className="flex flex-col">
      <SectionHeader title="Waiting to join" />
      <ul className="m-0 list-none p-0">
        {shown.map((invite) => {
          const busy = actions.pending.has(invite.id);
          return (
            <li className="flex items-center gap-4 border-b border-border py-2.5" key={invite.id}>
              <div className="flex min-w-0 flex-1 flex-col">
                <TextTip text={invite.email}>
                  <span className="truncate text-sm leading-5 font-medium text-foreground">{invite.email}</span>
                </TextTip>
                <span className="text-xs leading-4 text-muted-foreground">
                  {`${invite.department} · ${invite.role} · invited by ${invite.createdBy}`}
                </span>
              </div>
              <span
                className={`shrink-0 text-xs leading-4 ${invite.expiresSoon ? "font-medium text-warning-text" : "text-foreground-3"}`}
              >
                {invite.expiresLabel}
              </span>
              <div className="flex shrink-0 gap-1.5">
                <Button
                  aria-label={`New link for ${invite.email}`}
                  disabled={busy}
                  onClick={() => actions.onRenewInvite(invite)}
                  size={32}
                  variant="secondary"
                >
                  New link
                </Button>
                <Button
                  aria-label={`Revoke invite for ${invite.email}`}
                  disabled={busy}
                  onClick={() => actions.onRevokeInvite(invite)}
                  size={32}
                  variant="ghost"
                >
                  Revoke
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {shown.length < invites.length ? (
        <div className="-ml-3 pt-2">
          <Button onClick={() => setAll(true)} size={32} variant="ghost">
            {`Show ${invites.length - SHOWN} more`}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
