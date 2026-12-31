"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";

import { ProblemAlert } from "@/components/auth/problem-alert";
import { problemText, SESSION_ENDED } from "@/components/auth/sign-in-again";
import { ConfirmDialog } from "@/components/admin/sources/confirm-dialog";
import type {
  InvitedRowView,
  InviteInput,
  InviteState,
  PeopleFilter,
  PeopleTab,
  PersonRowView,
} from "@/lib/contracts/admin-manage-view";
import {
  ACCESS_DEPARTMENTS,
  ACCESS_ROLES,
  INVITE_WORKS,
  READ_ROLE_NAMES,
  SHORT_LINK_WORKS,
  type CreateInviteRequest,
  type CreateInviteResult,
  type GroupsResponse,
  type NewLinkResult,
  type OpenInvitesResponse,
  type PeopleChangeResult,
  type PeopleResponse,
  type SetAccessRequest,
} from "@/lib/contracts/people";
import { rememberViewedPerson } from "@/lib/chat/viewed-person";
import { departmentLabel } from "@/lib/labels";
import { rejectedAction } from "@/lib/rag/app-errors";
import { Button } from "@/ui/button";
import { useShell } from "@/components/shell/shell-context";

import { AccessDialog } from "./access-dialog";
import { InviteDialog } from "./invite-dialog";
import { LinkDialog, type ShownLink } from "./link-dialog";
import {
  absoluteInviteLink,
  filterGroups,
  filterInvites,
  filterPeople,
  firstName,
  inviteFailure,
  mapGroups,
  mapInvites,
  mapPeople,
  peopleNote,
} from "./people-mappers";
import type { PeopleRowActions } from "./people-table";
import { PeopleView } from "./people-view";
import { usePeopleList, type PeopleList } from "./use-people-list";

const DEPARTMENT_OPTIONS = ACCESS_DEPARTMENTS.map((value) => ({ value, label: departmentLabel(value) }));
const ROLE_OPTIONS = ACCESS_ROLES.map((value) => ({ value, label: READ_ROLE_NAMES[value] }));

/** The server actions the People page calls. Each answers with a result, never a throw. */
export type PeopleActions = {
  createInvite: (input: CreateInviteRequest) => Promise<CreateInviteResult>;
  setRole: (personId: string, role: "admin" | "member") => Promise<PeopleChangeResult>;
  setAccess: (personId: string, access: SetAccessRequest) => Promise<PeopleChangeResult>;
  removePerson: (personId: string) => Promise<PeopleChangeResult>;
  reenablePerson: (personId: string) => Promise<PeopleChangeResult>;
  erasePerson: (personId: string) => Promise<PeopleChangeResult>;
  revokeInvite: (inviteId: string) => Promise<PeopleChangeResult>;
  renewInvite: (inviteId: string) => Promise<NewLinkResult>;
  createResetLink: (personId: string) => Promise<NewLinkResult>;
};

type Confirm =
  | { kind: "demote"; person: PersonRowView }
  | { kind: "remove"; person: PersonRowView }
  | { kind: "erase"; person: PersonRowView }
  | { kind: "revoke"; invite: InvitedRowView };

function confirmCopy(confirm: Confirm): { title: string; body: string; confirmLabel: string } {
  if (confirm.kind === "demote") {
    const first = firstName(confirm.person.name);
    return {
      title: `Remove ${first}'s admin role?`,
      body: `${first} won't be able to manage sources or people anymore. What they can read stays the same. Open invites and reset links they made close too.`,
      confirmLabel: "Remove admin",
    };
  }
  if (confirm.kind === "remove") {
    return {
      title: `Remove ${confirm.person.name}?`,
      body: `${firstName(confirm.person.name)} loses access. Past chats and activity stay. Open invites and reset links they made close too.`,
      confirmLabel: "Remove",
    };
  }
  if (confirm.kind === "erase") {
    return {
      title: `Erase ${confirm.person.name}'s data?`,
      body: `This is ${confirm.person.email}. Their name, email, chats, answers, votes, requests, files in chats and connected apps are deleted. This can't be undone. What admins did and documents' history stay, without their name. Tickets stay too: only their full name and email are cut from the text, so a first name alone stays. Private documents they own stay closed to everyone. You can invite the same email again later.`,
      confirmLabel: "Erase data",
    };
  }
  return {
    title: `Revoke the invite for ${confirm.invite.email}?`,
    body: "The link stops working. You can invite them again later.",
    confirmLabel: "Revoke invite",
  };
}

/** Says how much of the list is shown, and offers the rest: the next page, or a retry after a failed load. */
function PeopleFooter({ list, searched }: { list: PeopleList; searched: boolean }) {
  if (list.failed) {
    return (
      <ProblemAlert action={{ label: "Retry search", onClick: list.retry }}>
        {list.signedOut ? SESSION_ENDED : "Couldn't load people. Try again."}
      </ProblemAlert>
    );
  }
  if (list.searching) return null;
  const shown = list.rows.length;
  if (shown >= list.matched) return null;
  return (
    <div className="flex flex-col items-center gap-2">
      {list.moreFailed && list.signedOut ? (
        <ProblemAlert>{SESSION_ENDED}</ProblemAlert>
      ) : list.moreFailed ? (
        <p className="text-[13px] text-destructive" role="alert">
          Couldn&apos;t load more people. Try again.
        </p>
      ) : null}
      <p className="text-[13px] text-muted-foreground">
        {searched
          ? `Showing ${shown} of ${list.matched} matches.`
          : `Showing ${shown} of ${list.matched}. Search to find anyone else.`}
      </p>
      {list.hasMore ? (
        <Button disabled={list.loadingMore} onClick={list.loadMore} variant="secondary">
          Load more
        </Button>
      ) : null}
    </div>
  );
}

/** The invite window with what it's doing. It lives only while it's open, so every opening starts empty. */
function InviteWindow({ createInvite, onClose }: Pick<PeopleActions, "createInvite"> & { onClose: () => void }) {
  const router = useRouter();
  const [state, setState] = useState<InviteState>({ status: "form" });

  async function submit(input: InviteInput) {
    setState({ status: "submitting" });
    const result = await createInvite({ email: input.email, role: input.role, department: input.department }).catch(
      (error: unknown): CreateInviteResult => rejectedAction("create_invite", error),
    );
    if (result.ok) {
      setState({ status: "done", link: absoluteInviteLink(window.location.origin, result.data.url), note: INVITE_WORKS });
      // Also when the window was closed meanwhile: the invite exists, so it's in the list.
      router.refresh();
    } else if (result.error.code === "FORBIDDEN" || result.error.code === "AUTH_REQUIRED") {
      // A refusal says why (the demo: "Changes are turned off in this demo."), and so does an ended session; validation text stays generic.
      setState({ status: "form", error: problemText(result.error) });
    } else {
      setState(inviteFailure(result.error.reason));
    }
  }

  return <InviteDialog departments={DEPARTMENT_OPTIONS} onClose={onClose} onSubmit={submit} roles={ROLE_OPTIONS} state={state} />;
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
  const { navigate, showToast } = useShell();
  const [tab, setTab] = useState<PeopleTab>("people");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<PeopleFilter>("all");
  const [inviteOpen, setInviteOpen] = useState(false);
  // The account menu's Invite people asks for the window in the address, also from this page.
  const inviteAsked = useSearchParams().get("invite") === "1";
  const [shownLink, setShownLink] = useState<ShownLink | null>(null);
  const [notice, setNotice] = useState<string | undefined>();
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [access, setAccess] = useState<{ person: PersonRowView; error?: string } | null>(null);

  const list = usePeopleList(people, tab === "people" ? query : "", tab === "people" && filter === "admins");
  const peopleRows = useMemo(() => mapPeople(list.rows), [list.rows]);
  const inviteRows = useMemo(() => mapInvites(invites.invites), [invites.invites]);
  const groupRows = useMemo(() => mapGroups(groups.groups), [groups.groups]);

  /** Runs one change for a row: its controls wait, a refusal shows above the table, success reloads the page data. */
  async function change<T extends PeopleChangeResult | NewLinkResult>(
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

  async function changeRow(id: string, run: () => Promise<PeopleChangeResult>) {
    const result = await change(id, run);
    if (!result.ok) {
      setNotice(problemText(result.error));
    }
    return result;
  }

  async function confirmed() {
    if (!confirm) return;
    if (confirm.kind === "demote") {
      await changeRow(confirm.person.id, () => actions.setRole(confirm.person.id, "member"));
    } else if (confirm.kind === "remove") {
      await changeRow(confirm.person.id, () => actions.removePerson(confirm.person.id));
    } else if (confirm.kind === "erase") {
      const result = await changeRow(confirm.person.id, () => actions.erasePerson(confirm.person.id));
      if (result.ok) {
        showToast({
          key: "person-erased",
          text: result.finished === false ? "Name and sign-in erased. Their last chats go in the next minutes." : "Data erased.",
        });
      }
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
      return result.ok ? null : { person, error: problemText(result.error) };
    });
  }

  /** Makes a single-use link for a row and shows it, the only time it can be seen. */
  async function makeLink(
    id: string,
    run: () => Promise<NewLinkResult>,
    words: { title: string; label: string; note: string },
  ) {
    const result = await change(id, run);
    if (result.ok) {
      setShownLink({ ...words, link: absoluteInviteLink(window.location.origin, result.data.url) });
    } else {
      setNotice(problemText(result.error));
    }
  }

  const rowActions: PeopleRowActions = {
    pending,
    onViewAs: (person) => {
      rememberViewedPerson({
        id: person.id,
        displayName: person.name,
        department: person.departments[0] ?? null,
        readableDocuments: person.readableCount,
      });
      navigate(`/chat?viewAs=${encodeURIComponent(person.id)}`);
    },
    onRoleChange: (person, role) => {
      if (role === "Member") {
        setConfirm({ kind: "demote", person });
      } else {
        void changeRow(person.id, () => actions.setRole(person.id, "admin"));
      }
    },
    onEditAccess: (person) => setAccess({ person }),
    onRemove: (person) => setConfirm({ kind: "remove", person }),
    onErase: (person) => setConfirm({ kind: "erase", person }),
    onReenable: (person) => void changeRow(person.id, () => actions.reenablePerson(person.id)),
    onRevokeInvite: (row) => setConfirm({ kind: "revoke", invite: row }),
    onRenewInvite: (row) =>
      void makeLink(row.id, () => actions.renewInvite(row.id), {
        title: "New invite link",
        label: "Invite link",
        note: `${INVITE_WORKS} The old link no longer works.`,
      }),
    onResetLink: (person) =>
      void makeLink(person.id, () => actions.createResetLink(person.id), {
        title: `Reset link for ${person.name}`,
        label: "Reset link",
        note: `${SHORT_LINK_WORKS} Send it only to ${firstName(person.name)}: whoever has it can set the password and sign in as them. Their password stays the same until it's used.`,
      }),
  };

  function closeInvite() {
    setInviteOpen(false);
    if (inviteAsked) window.history.replaceState(null, "", window.location.pathname);
  }

  const confirmBusy =
    confirm !== null && pending.has(confirm.kind === "revoke" ? confirm.invite.id : confirm.person.id);
  // No one is invited as an admin, so the Admins filter leaves invites out.
  const shownInvites = filter === "admins" ? [] : filterInvites(inviteRows, query);
  const narrowed = query.trim() !== "" || filter === "admins";
  // Until the server answers a search, the matches among the rows already here stand in for it.
  const shownPeople = list.searching ? filterPeople(peopleRows, query, filter === "admins") : peopleRows;

  return (
    <>
      <PeopleView
        actions={rowActions}
        adminCount={people.adminTotal}
        filter={filter}
        groupCount={groupRows.length}
        groups={filterGroups(groupRows, query)}
        invites={shownInvites}
        footer={<PeopleFooter list={list} searched={narrowed} />}
        headline={`${people.enabledTotal} ${people.enabledTotal === 1 ? "person" : "people"} can sign in`}
        noMatch={!list.searching && !list.failed && list.matched === 0 && shownInvites.length === 0}
        note={peopleNote(people.adminTotal, inviteRows)}
        notice={notice ? <ProblemAlert>{notice}</ProblemAlert> : undefined}
        onFilterChange={setFilter}
        onInvite={() => setInviteOpen(true)}
        onQueryChange={setQuery}
        onTabChange={(next) => {
          setTab(next);
          setQuery("");
        }}
        people={shownPeople}
        peopleCount={people.total}
        query={query}
        readableTotal={people.activeDocuments > 0 ? people.activeDocuments : undefined}
        tab={tab}
      />
      {inviteOpen || inviteAsked ? (
        <InviteWindow createInvite={actions.createInvite} onClose={closeInvite} />
      ) : null}
      {shownLink ? <LinkDialog onClose={() => setShownLink(null)} shown={shownLink} /> : null}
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
