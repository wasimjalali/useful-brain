import type { DocumentDates } from "@/lib/contracts/library";
import type { ReplacedDatesChoice, UploadDatesNeeded } from "@/lib/contracts/sources";
import { datesPhrase } from "@/lib/document-dates";
import { Button } from "@/ui/button";
import { TextTip } from "@/ui/tip";

function replaceEffect({ effectiveDate, reviewBy }: DocumentDates): string {
  if (effectiveDate === null && reviewBy === null) return "Replace clears them, because no dates are set below.";
  if (effectiveDate === null || reviewBy === null) return "Replace uses the date set below and clears the other one.";
  return "Replace uses the dates set below.";
}

/** Asked once per batch: its files replace documents that have other dates, and nothing uploads until one wins. */
export function DatesQuestion({
  files,
  dates,
  onAnswer,
}: {
  /** The files and the dates of the documents they replace. */
  files: UploadDatesNeeded["datesNeeded"];
  /** The dates the batch itself has. */
  dates: DocumentDates;
  onAnswer: (choice: ReplacedDatesChoice) => void;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-card bg-fill px-3.5 py-3 text-[13px] leading-5">
      <div className="flex flex-col gap-2" role="alert">
        <p className="m-0 font-medium text-foreground">
          {files.length === 1
            ? "1 file replaces a document that has dates"
            : `${files.length} files replace documents that have dates`}
        </p>
        <ul aria-label="Current dates" className="m-0 flex list-none flex-col gap-1.5 p-0">
          {files.map((file) => (
            <li className="flex min-w-0 flex-col" key={file.name}>
              <TextTip text={file.name}>
                <span className="truncate text-foreground">{file.name}</span>
              </TextTip>
              <span className="text-xs leading-4 text-foreground-3">{datesPhrase(file)}</span>
            </li>
          ))}
        </ul>
        <p className="m-0 text-foreground-3">Keep leaves these dates as they are. {replaceEffect(dates)}</p>
      </div>
      <div className="flex gap-2">
        <Button onClick={() => onAnswer("keep")} size={32} variant="primary">
          Keep dates
        </Button>
        <Button onClick={() => onAnswer("replace")} size={32} variant="secondary">
          Replace dates
        </Button>
      </div>
    </div>
  );
}
