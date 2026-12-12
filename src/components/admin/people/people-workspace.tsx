"use client";

import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";

import { ConfirmDialog } from "@/components/admin/sources/confirm-dialog";
import type {
  InvitedRowView,
  InviteInput,
  InviteState,
  PeopleTab,
  PersonRowView,
} from "@/lib/contracts/admin-manage-view";
import {
  NORTHWIND_DEPARTMENTS,
  NORTHWIND_ROLES,
  READ_ROLE_NAMES,
  type CreateInviteRequest,
  type CreateInviteResult,
  type GroupsResponse,
  type OpenInvitesResponse,
  type PeopleChangeResult,
  type PeopleResponse,
  type RenewInviteResult,
  type SetAccessRequest,
} from "@/lib/contracts/people";
import { departmentLabel } from "@/lib/labels";
import { rejectedAction } from "@/lib/rag/app-errors";
import { InlineAlert } from "@/ui/inline-alert";

import { AccessDialog } from "./access-dialog";
import { InviteDialog } from "./invite-dialog";
import {
  absoluteInviteLink,
  expiresLabel,
  filterGroups,
  filterInvites,
  filterPeople,
  firstName,
  inviteFailure,
  mapGroups,
  mapInvites,
  mapPeople,
} from "./people-mappers";
import type { PeopleRowActions } from "./people-table";
import { PeopleView } from "./people-view";

const DEPARTMENT_OPTIONS = NORTHWIND_DEPARTMENTS.map((value) => ({ value, label: departmentLabel(value) }));
const ROLE_OPTIONS = NORTHWIND_ROLES.map((value) => ({ value, label: READ_ROLE_NAMES[value] }));

/** The server actions the People page calls. Each answers with a result, never a throw. */
export type PeopleActions = {
  createInvite: (input: CreateInviteRequest) => Promise<CreateInviteResult>;
  setRole: (personId: string, role: "admin" | "member") => Promise<PeopleChangeResult>;
  setAccess: (personId: string, access: SetAccessRequest) => Promise<PeopleChangeResult>;
  removePerson: (personId: string) => Promise<PeopleChangeResult>;
  reenablePerson: (personId: string) => Promise<PeopleChangeResult>;
  revokeInvite: (inviteId: string) => Promise<PeopleChangeResult>;
  renewInvite: (inviteId: string) => Promise<RenewInviteResult>;
};

type Confirm =
  | { kind: "demote"; person: PersonRowView }
  | { kind: "remove"; person: PersonRowView }
  | { kind: "revoke"; invite: InvitedRowView };

function confirmCopy(confirm: Confirm): { title: string; body: string; confirmLabel: string } {
  if (confirm.kind === "demote") {
    const first = firstName(confirm.person.name);
    return {
      title: `Remove ${first}'s admin role?`,
      body: `${first} won't be able to manage sources or people anymore. What they can read stays the same.`,
      confirmLabel: "Remove admin",
    };
  }
  if (confirm.kind === "remove") {
    return {
      title: `Remove ${confirm.person.name}?`,
      body: `${firstName(confirm.person.name)} loses access. Past chats and activity stay.`,
      confirmLabel: "Remove",
    };
  }
  return {
    title: `Revoke the invite for ${confirm.invite.email}?`,
    body: "The link stops working. You can invite them again later.",
    confirmLabel: "Revoke invite",
  };
}

export function PeopleWorkspace({
  people,
  groups,
  invites,
  actions,
}: {
  people: PeopleResponse;
  groups: GroupsResponse;
  invites: OpenInvitesResponse;
  actions: PeopleActions;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<PeopleTab>("people");
  const [query, setQuery] = useState("");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [invite, setInvite] = useState<InviteState>({ status: "form" });
  const inviteRequest = useRef(0);
  const [renewed, setRenewed] = useState<Extract<InviteState, { status: "done" }> | null>(null);
  const [notice, setNotice] = useState<string | undefined>();
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [access, setAccess] = useState<{ person: PersonRowView; error?: string } | null>(null);

  const peopleRows = useMemo(() => mapPeople(people.people), [people.people]);
  const inviteRows = useMemo(() => mapInvites(invites.invites), [invites.invites]);
  const groupRows = useMemo(() => mapGroups(groups.groups), [groups.groups]);

  /** Runs one change for a row: its controls wait, a refusal shows above the table, success reloads the page data. */
  async function change<T extends PeopleChangeResult | RenewInviteResult>(
    id: string,
    run: () => Promise<T>,
  ): Promise<T | ReturnType<typeof rejectedAction>> {
    setNotice(undefined);
    setPending((current) => new Set(current).add(id));
    try {
      const result = await run().catch((error: unknown) => rejectedAction("people_change", error));
      if (result.ok) {
        router.refresh();
      }
      return result;
    } finally {
      setPending((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    }
  }

  async function changeRow(id: string, run: () => Promise<PeopleChangeResult>): Promise<boolean> {
    const result = await change(id, run);
    if (!result.ok) {
      setNotice(result.error.message);
    }
    return result.ok;
  }

  async function confirmed() {
    if (!confirm) return;
    if (confirm.kind === "demote") {
      await changeRow(confirm.person.id, () => actions.setRole(confirm.person.id, "member"));
    } else if (confirm.kind === "remove") {
      await changeRow(confirm.person.id, () => actions.removePerson(confirm.person.id));
    } else {
      await changeRow(confirm.invite.id, () => actions.revokeInvite(confirm.invite.id));
    }
    setConfirm(null);
  }

  async function saveAccess(next: SetAccessRequest) {
    if (!access) return;
    const { person } = access;
    const result = await change(person.id, () => actions.setAccess(person.id, next));
    // Only touch the dialog if it's still this person's: a late answer never reopens a cancelled one.
    setAccess((current) => {
      if (current?.person.id !== person.id) return current;
      return result.ok ? null : { person, error: result.error.message };
    });
  }

  async function renew(row: InvitedRowView) {
    const result = await change(row.id, () => actions.renewInvite(row.id));
    if (result.ok) {
      setRenewed({
        status: "done",
        link: absoluteInviteLink(window.location.origin, result.data.url),
        expiresLabel: expiresLabel(result.data.expiresAt),
        replaced: true,
      });
    } else {
      setNotice(result.error.message);
    }
  }

  const rowActions: PeopleRowActions = {
    pending,
    onViewAs: (person) => router.push(`/chat?viewAs=${encodeURIComponent(person.id)}`),
    onRoleChange: (person, role) => {
      if (role === "Member") {
        setConfirm({ kind: "demote", person });
      } else {
        void changeRow(person.id, () => actions.setRole(person.id, "admin"));
      }
    },
    onEditAccess: (person) => setAccess({ person }),
    onRemove: (person) => setConfirm({ kind: "remove", person }),
    onReenable: (person) => void changeRow(person.id, () => actions.reenablePerson(person.id)),
    onRevokeInvite: (row) => setConfirm({ kind: "revoke", invite: row }),
    onRenewInvite: (row) => void renew(row),
  };

  async function submit(input: InviteInput) {
    const request = ++inviteRequest.current;
    setInvite({ status: "submitting" });
    const result = await actions
      .createInvite({ email: input.email, role: input.role, department: input.department })
      .catch((error: unknown): CreateInviteResult => rejectedAction("create_invite", error));
    if (request !== inviteRequest.current) {
      return;
    }
    if (result.ok) {
      setInvite({
        status: "done",
        link: absoluteInviteLink(window.location.origin, result.data.url),
        expiresLabel: expiresLabel(result.data.expiresAt),
      });
      router.refresh();
    } else if (result.error.code === "FORBIDDEN") {
      // A refusal says why (the demo: "Changes are turned off in this demo."); validation text stays generic.
      setInvite({ status: "form", error: result.error.message });
    } else {
      setInvite(inviteFailure(result.error.reason));
    }
  }

  function close() {
    inviteRequest.current += 1;
    setInviteOpen(false);
    setInvite({ status: "form" });
  }

  const confirmBusy =
    confirm !== null && pending.has(confirm.kind === "revoke" ? confirm.invite.id : confirm.person.id);
  const shownInvites = filterInvites(inviteRows, query);
  // The list stops at PEOPLE_LIST_CAP rows; say so instead of letting the count and the rows disagree.
  const unlisted = people.total - people.people.length;
  const notices = [
    notice ? <InlineAlert key="notice">{notice}</InlineAlert> : null,
    tab === "people" && unlisted > 0 ? (
      <InlineAlert key="unlisted">{`${unlisted} more people aren't shown. Search can't reach them yet.`}</InlineAlert>
    ) : null,
  ].filter(Boolean);

  return (
    <>
      <PeopleView
        actions={rowActions}
        groupCount={groupRows.length}
        groups={filterGroups(groupRows, query)}
        invites={shownInvites}
        notice={notices.length > 0 ? <div className="flex flex-col gap-2">{notices}</div> : undefined}
        onInvite={() => setInviteOpen(true)}
        onQueryChange={setQuery}
        onTabChange={(next) => {
          setTab(next);
          setQuery("");
        }}
        people={filterPeople(peopleRows, query)}
        peopleCount={people.total + inviteRows.length}
        query={query}
        readableTotal={people.activeDocuments > 0 ? people.activeDocuments : undefined}
        tab={tab}
      />
      {inviteOpen ? (
        <InviteDialog
          departments={DEPARTMENT_OPTIONS}
          onClose={close}
          onSubmit={submit}
          roles={ROLE_OPTIONS}
          state={invite}
        />
      ) : null}
      {renewed ? (
        <InviteDialog
          departments={DEPARTMENT_OPTIONS}
          onClose={() => setRenewed(null)}
          onSubmit={() => undefined}
          roles={ROLE_OPTIONS}
          state={renewed}
          title="New invite link"
        />
      ) : null}
      {access ? (
        <AccessDialog
          busy={pending.has(access.person.id)}
          error={access.error}
          initial={{ roles: access.person.roles, departments: access.person.departments }}
          name={access.person.name}
          onClose={() => setAccess(null)}
          onSave={(next) => void saveAccess(next)}
        />
      ) : null}
      {confirm ? (
        <ConfirmDialog
          {...confirmCopy(confirm)}
          busy={confirmBusy}
          onCancel={() => setConfirm(null)}
          onConfirm={() => void confirmed()}
        />
      ) : null}
    </>
  );
}
