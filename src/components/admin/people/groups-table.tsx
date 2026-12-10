import {
  PlainTableCell,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderRow,
  TableRow,
} from "@/ui/table";
import type { GroupRowView } from "@/lib/contracts/admin-manage-view";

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
      <TableBody>
        {groups.map((group) => (
          <TableRow key={group.id}>
            <TableCell className="font-medium leading-[inherit]">{group.name}</TableCell>
            <TableCell>{group.type}</TableCell>
            <PlainTableCell className="text-right text-[13px]">{group.people}</PlainTableCell>
            <TableCell>{group.addsDocuments}</TableCell>
            <TableCell className="font-mono text-xs leading-4 text-foreground-3">{group.rule}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
