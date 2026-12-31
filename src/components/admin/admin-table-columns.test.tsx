import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ActivityTable } from "./activity/activity-table";
import { GroupsTable } from "./people/groups-table";
import { PeopleTable } from "./people/people-table";

// The narrowest table the app promises: a 1024px window, less the rail and the page padding.
const TABLE_AT_1024 = 684;
const ROW_PADDING = 24;

/** What the one flexible column gets once the fixed tracks, the gaps and the row padding are taken out. */
function flexibleWidth(template: string, gap: number) {
  const tracks = template.split(" ");
  const fixed = tracks.reduce((sum, track) => sum + (track.endsWith("px") ? parseInt(track, 10) : 0), 0);
  return TABLE_AT_1024 - ROW_PADDING - fixed - gap * (tracks.length - 1);
}

const actions = {
  onViewAs: () => {},
  onRoleChange: () => {},
  onEditAccess: () => {},
  onResetLink: () => {},
  onRemove: () => {},
  onReenable: () => {},
  onErase: () => {},
  onRevokeInvite: () => {},
  onRenewInvite: () => {},
  pending: new Set<string>(),
};

describe("admin tables at a 1024px window", () => {
  it.each([
    ["People", <PeopleTable actions={actions} key="p" people={[]} />, 16],
    ["Groups", <GroupsTable groups={[]} key="g" />, 16],
    ["Activity", <ActivityTable key="a" loadTrace={() => {}} rows={[]} traces={{}} />, 12],
  ])("%s keeps room for its text column", (name, table, gap) => {
    render(table);
    const element = screen.getByRole("table", { name });
    const template = element.style.getPropertyValue("--table-cols-under-64rem");
    expect(flexibleWidth(template, gap)).toBeGreaterThanOrEqual(140);
    // One track for each column left in view.
    const inView = screen.getAllByRole("columnheader").filter((head) => !head.classList.contains("@max-5xl:hidden"));
    expect(inView).toHaveLength(template.split(" ").length);
  });
});
