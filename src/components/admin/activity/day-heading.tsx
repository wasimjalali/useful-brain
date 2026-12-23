import { TableBody } from "@/ui/table";

/** The line that starts a day's rows. The server and the first paint show UTC, and say so. */
export function DayHeading({ day, timeZone }: { day: string; timeZone: string | undefined }) {
  return (
    <TableBody>
      <tr className="block" role="row">
        <th className="block px-3 pt-5 pb-1.5 text-left text-xs leading-4 font-medium text-foreground-3" scope="rowgroup">
          {timeZone ? `${day}, ${timeZone}` : day}
        </th>
      </tr>
    </TableBody>
  );
}
