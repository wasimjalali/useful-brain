import {
  Table,
  TableCell,
  TableHead,
  TableHeaderRow,
  TableRow,
} from "@/ui/table";
import type { GroupRowView } from "@/lib/contracts/admin-manage-view";
import { Tip } from "@/ui/tip";

const COLUMNS = "minmax(0,1fr) 110px 90px 150px 260px";

export function GroupsTable({ groups }: { groups: GroupRowView[] }) {
  return (
    <Table columns={COLUMNS} label="Groups">
      <TableHeaderRow>
        <TableHead>Group</TableHead>
        <TableHead>Type</TableHead>
        <TableHead>
          <span className="block text-right">People</span>
        </TableHead>
        <TableHead>Adds documents</TableHead>
        <TableHead>Rule</TableHead>
      </TableHeaderRow>
      {groups.map((group) => (
        <TableRow key={group.id}>
          <Tip text={group.name}>
            <div className="truncate text-[13px] font-medium" role="cell">
              {group.name}
            </div>
          </Tip>
          <TableCell>{group.type}</TableCell>
          <div className="text-right text-[13px]" role="cell">
            {group.people}
          </div>
          <TableCell>{group.addsDocuments}</TableCell>
          <Tip text={group.rule}>
            <div className="truncate font-mono text-xs leading-4 text-foreground-3" role="cell">
              {group.rule}
            </div>
          </Tip>
        </TableRow>
      ))}
    </Table>
  );
}
