import { EyeIcon } from "@/components/icons";
import { Button } from "@/ui/button";
import { Meter } from "@/ui/meter";
import {
  PlainTableCell,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderRow,
  TableRow,
  TableRowActions,
} from "@/ui/table";
import type { PersonRowView } from "@/lib/contracts/admin-manage-view";
import { Tip } from "@/ui/tip";

const COLUMNS = "minmax(0,1fr) 92px 120px 150px 120px 108px";

function initialsOf(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join("");
}

export function PeopleTable({
  people,
  readableTotal,
  onViewAs,
}: {
  people: PersonRowView[];
  readableTotal?: number;
  onViewAs: (person: PersonRowView) => void;
}) {
  return (
    <Table columns={COLUMNS} label="People">
      <TableHeaderRow>
        <TableHead>Name</TableHead>
        <TableHead>Role</TableHead>
        <TableHead>Department</TableHead>
        <TableHead>Documents readable</TableHead>
        <TableHead>Last active</TableHead>
        <TableHead>
          <span className="sr-only">Actions</span>
        </TableHead>
      </TableHeaderRow>
      <TableBody>
        {people.map((person) => (
          <TableRow key={person.id} tall>
            <PlainTableCell className="flex min-w-0 items-center gap-3">
              <span
                aria-hidden="true"
                className="grid size-[30px] shrink-0 place-items-center rounded-full bg-border-strong text-[11px] font-semibold tracking-[-0.02em]"
              >
                {initialsOf(person.name)}
              </span>
              <span className="flex min-w-0 flex-col gap-px">
                <Tip text={person.name}>
                  <span className="truncate text-[13px] leading-[18px] font-medium">{person.name}</span>
                </Tip>
                <Tip text={person.email}>
                  <span className="truncate text-xs leading-4 text-muted-foreground">{person.email}</span>
                </Tip>
              </span>
            </PlainTableCell>
            <TableCell>{person.role}</TableCell>
            <TableCell>{person.department}</TableCell>
            <PlainTableCell className="flex items-center gap-2.5">
              <span className="min-w-[22px] text-[13px]">{person.readableCount}</span>
              {readableTotal ? (
                <Meter
                  className="w-[72px]"
                  label="Documents readable"
                  percent={Math.round((person.readableCount / readableTotal) * 100)}
                  tone="muted"
                  valueText={`${person.readableCount} of ${readableTotal}`}
                />
              ) : null}
            </PlainTableCell>
            <TableCell>{person.lastActiveLabel}</TableCell>
            <TableRowActions>
              <Button
                aria-label={`View as ${person.name}`}
                icon={<EyeIcon className="size-3.5" />}
                onClick={() => onViewAs(person)}
                size={32}
                variant="secondary"
              >
                View as
              </Button>
            </TableRowActions>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
