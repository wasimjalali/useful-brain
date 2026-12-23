type Day<Row> = { day: string; rows: Row[] };

/** Rows, newest first as Brain sends them, split where the day changes in the given time zone. */
export function groupByDay<Row extends { createdAt: number }>(rows: Row[], timeZone?: string): Day<Row>[] {
  const format = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone });
  const days: Day<Row>[] = [];
  for (const row of rows) {
    const day = format.format(row.createdAt).replace(",", "");
    const last = days[days.length - 1];
    if (last?.day === day) last.rows.push(row);
    else days.push({ day, rows: [row] });
  }
  return days;
}
