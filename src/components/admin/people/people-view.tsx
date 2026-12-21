"use client";

import { UserPlusIcon } from "@/components/icons";
import { Button } from "@/ui/button";
import { SearchField } from "@/ui/field";
import { Segmented } from "@/ui/segmented";
import type { ReactNode } from "react";

import type {
  GroupRowView,
  InvitedRowView,
  PeopleTab,
  PersonRowView,
} from "@/lib/contracts/admin-manage-view";
import { PEOPLE_QUERY_MAX } from "@/lib/contracts/people";

import { GroupsTable } from "./groups-table";
import { PeopleTable, type PeopleRowActions } from "./people-table";

export function PeopleView({
  tab,
  peopleCount,
  groupCount,
  query,
  people,
  invites,
  groups,
  readableTotal,
  notice,
  footer,
  actions,
  onTabChange,
  onQueryChange,
  onInvite,
}: {
  tab: PeopleTab;
  peopleCount: number;
  groupCount: number;
  query: string;
  /** Rows already filtered by the query. */
  people: PersonRowView[];
  /** Open invites, already filtered by the query. */
  invites: InvitedRowView[];
  groups: GroupRowView[];
  /** Active document count used as the bar denominator. Omit to hide the bars. */
  readableTotal?: number;
  /** A refused or failed change, shown above the table. */
  notice?: ReactNode;
  /** Under the people table: how many are shown, and the way to more. */
  footer?: ReactNode;
  actions: PeopleRowActions;
  onTabChange: (tab: PeopleTab) => void;
  onQueryChange: (query: string) => void;
  onInvite: () => void;
}) {
  return (
    <div className="flex flex-col">
      <header className="flex items-end gap-2 px-12 pt-9">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl leading-8 font-semibold tracking-[-0.02em]">People</h1>
          <p className="mt-1 text-[13px] leading-5 text-foreground-3">
            Access follows department and role; admin doesn&apos;t grant read access. Use View as to check what someone can read.
          </p>
        </div>
        <Button
          icon={<UserPlusIcon className="size-[15px]" />}
          onClick={onInvite}
          size={36}
          variant="primary"
        >
          Invite people
        </Button>
      </header>
      <div className="flex flex-wrap items-center gap-3 px-12 pt-6">
        <Segmented
          label="People or groups"
          mode="tablist"
          onChange={(value) => onTabChange(value as PeopleTab)}
          options={[
            { value: "people", label: "People", count: peopleCount },
            { value: "groups", label: "Groups", count: groupCount },
          ]}
          value={tab}
        />
        <SearchField
          label={tab === "people" ? "Search name, email or department" : "Search groups"}
          onChange={onQueryChange}
          maxLength={PEOPLE_QUERY_MAX}
          placeholder={tab === "people" ? "Search name, email or department" : "Search groups"}
          value={query}
          width={300}
        />
      </div>
      {notice ? <div className="px-12 pt-4">{notice}</div> : null}
      <div className="px-9 pt-4 pb-6">
        {tab === "people" ? (
          <PeopleTable actions={actions} invites={invites} people={people} readableTotal={readableTotal} />
        ) : (
          <GroupsTable groups={groups} />
        )}
        {tab === "people" && footer ? <div className="px-3 pt-4">{footer}</div> : null}
      </div>
    </div>
  );
}
