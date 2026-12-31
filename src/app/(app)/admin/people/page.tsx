import {
  createInviteAction,
  createResetLinkAction,
  erasePersonAction,
  reenablePersonAction,
  removePersonAction,
  renewInviteAction,
  revokeInviteAction,
  setAccessAction,
  setRoleAction,
} from "@/app/admin-people-actions";
import { PeopleWorkspace } from "@/components/admin/people/people-workspace";
import { brainJson } from "@/lib/cf/brain-client";
import type { GroupsResponse, OpenInvitesResponse, PeopleResponse } from "@/lib/contracts/people";
import { PageHeader } from "@/ui/page-header";
import { RetryAlert } from "@/ui/retry-alert";
import { ScrollPane } from "@/ui/scroll-pane";

export const dynamic = "force-dynamic";

export default async function PeoplePage() {
  let data: { people: PeopleResponse; groups: GroupsResponse; invites: OpenInvitesResponse } | null = null;
  try {
    const [people, groups, invites] = await Promise.all([
      brainJson<PeopleResponse>("/admin/people"),
      brainJson<GroupsResponse>("/admin/groups"),
      brainJson<OpenInvitesResponse>("/admin/invites"),
    ]);
    data = { people, groups, invites };
  } catch {
    data = null;
  }
  if (!data) {
    return (
      <ScrollPane className="flex-1">
        <PageHeader title="People" />
        <div className="px-12 pt-6">
          <RetryAlert>{"Couldn't load people."}</RetryAlert>
        </div>
      </ScrollPane>
    );
  }
  return (
    <ScrollPane className="flex-1">
      <PeopleWorkspace
        actions={{
          createInvite: createInviteAction,
          setRole: setRoleAction,
          setAccess: setAccessAction,
          removePerson: removePersonAction,
          reenablePerson: reenablePersonAction,
          erasePerson: erasePersonAction,
          revokeInvite: revokeInviteAction,
          renewInvite: renewInviteAction,
          createResetLink: createResetLinkAction,
        }}
        groups={data.groups}
        invites={data.invites}
        people={data.people}
      />
    </ScrollPane>
  );
}
