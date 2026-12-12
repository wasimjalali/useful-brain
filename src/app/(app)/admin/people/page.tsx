import {
  createInviteAction,
  reenablePersonAction,
  removePersonAction,
  renewInviteAction,
  revokeInviteAction,
  setAccessAction,
  setRoleAction,
} from "@/app/admin-people-actions";
import { InlineAlert } from "@/ui/inline-alert";
import { PeopleWorkspace } from "@/components/admin/people/people-workspace";
import { PageBody } from "@/components/shell/page-body";
import { brainJson } from "@/lib/cf/brain-client";
import type { GroupsResponse, OpenInvitesResponse, PeopleResponse } from "@/lib/contracts/people";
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
      <PageBody>
        <InlineAlert>Couldn&apos;t load people. Try again.</InlineAlert>
      </PageBody>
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
          revokeInvite: revokeInviteAction,
          renewInvite: renewInviteAction,
        }}
        groups={data.groups}
        invites={data.invites}
        people={data.people}
      />
    </ScrollPane>
  );
}
