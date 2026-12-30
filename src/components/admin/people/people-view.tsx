"use client";

import { UserPlusIcon, UsersIcon } from "@/components/icons";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { SearchField } from "@/ui/field";
import { FilterChips } from "@/ui/filter-chip";
import { PageHeader } from "@/ui/page-header";
import { HEADLINE } from "@/ui/panel";
import { Segmented } from "@/ui/segmented";
import type { ReactNode } from "react";

import type {
  GroupRowView,
  InvitedRowView,
  PeopleFilter,
  PeopleTab,
  PersonRowView,
} from "@/lib/contracts/admin-manage-view";
import { PEOPLE_QUERY_MAX } from "@/lib/contracts/people";

import { GroupsTable } from "./groups-table";
import { InviteList } from "./invite-list";
import { PeopleTable, type PeopleRowActions } from "./people-table";

function emptyTitle(tab: PeopleTab, filter: PeopleFilter, query: string): string {
  if (tab === "groups") return `No groups match "${query.trim()}"`;
  return query.trim() ? `No ${filter === "admins" ? "admins match" : "one matches"} "${query.trim()}"` : "No admins";
}

export function PeopleView({
  headline,
  note,
  tab,
  filter,
  adminCount,
  peopleCount,
  groupCount,
  query,
  people,
  invites,
  groups,
  readableTotal,
  notice,
  footer,
  noMatch = false,
  actions,
  onTabChange,
  onFilterChange,
  onQueryChange,
  onInvite,
}: {
  /** Who the workspace has, in one line. */
  headline: string;
  note: string;
  tab: PeopleTab;
  filter: PeopleFilter;
  adminCount: number;
  peopleCount: number;
  groupCount: number;
  query: string;
  /** Rows already filtered by the query. */
  people: PersonRowView[];
  /** Open invites, already filtered by the query. */
  invites: InvitedRowView[];
  groups: GroupRowView[];
  /** How many documents are live, for "31 of 62". Omit when nothing is. */
  readableTotal?: number;
  /** A refused or failed change, shown above the table. */
  notice?: ReactNode;
  /** Under the people table: how many are shown, and the way to more. */
  footer?: ReactNode;
  /** The search is answered and holds no one, invites included. */
  noMatch?: boolean;
  actions: PeopleRowActions;
  onTabChange: (tab: PeopleTab) => void;
  onFilterChange: (filter: PeopleFilter) => void;
  onQueryChange: (query: string) => void;
  onInvite: () => void;
}) {
  return (
    <div className="flex flex-col">
      <PageHeader
        actions={
          <Button icon={<UserPlusIcon className="size-[15px]" />} onClick={onInvite} variant="primary">
            Invite people
          </Button>
        }
        subtitle="Admins manage people. Department and role decide what they can read. Counts and View as leave out private documents."
        title="People"
      />
      <div className="flex flex-col gap-1 px-12 pt-6">
        <h2 className={HEADLINE}>{headline}</h2>
        <p className="m-0 text-sm leading-5 text-foreground-3">{note}</p>
      </div>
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
        {tab === "people" ? (
          <FilterChips
            label="Filter by role"
            onChange={onFilterChange}
            options={[
              { value: "all", label: "Everyone" },
              { value: "admins", label: "Admins", count: adminCount },
            ]}
            value={filter}
          />
        ) : null}
      </div>
      {notice ? <div className="px-12 pt-4">{notice}</div> : null}
      {tab === "people" && invites.length > 0 ? (
        <div className="px-12 pt-6">
          <InviteList actions={actions} invites={invites} />
        </div>
      ) : null}
      <div className="px-9 pt-4 pb-6">
        {tab === "groups" && groups.length > 0 ? <GroupsTable groups={groups} /> : null}
        {tab === "people" && people.length > 0 ? (
          <PeopleTable actions={actions} people={people} readableTotal={readableTotal} />
        ) : null}
        {(tab === "people" ? noMatch : groups.length === 0) ? (
          <EmptyState icon={<UsersIcon />} live title={emptyTitle(tab, filter, query)}>
            <Button
              onClick={() => {
                onQueryChange("");
                onFilterChange("all");
              }}
              size={32}
              variant="secondary"
            >
              {tab === "people" ? "Show everyone" : "Show all groups"}
            </Button>
          </EmptyState>
        ) : null}
        {tab === "people" && footer ? <div className="px-3 pt-4">{footer}</div> : null}
      </div>
    </div>
  );
}
