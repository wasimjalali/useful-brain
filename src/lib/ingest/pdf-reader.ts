import { fileExtension } from "./upload-validation";

/**
 * The version of what a PDF's text is read with. Raise it when `extract.ts` starts reading something in PDFs it used to
 * miss: the Drive sync then reads PDFs an older version read again, a few per check. Raise WHOLE_READER with it, unless
 * the new version only helps with PDFs that were refused.
 */
export const PDF_READER = 4;

/** What this version or a later one read is as good as what today's would. Version 3 joins slices and tiles, version 4 reads 60 pictures a file, not 40: both only read what was refused. */
const WHOLE_READER = 2;

/** What those files were refused with: unreadable, or no text when slices are small. */
const REFUSALS_TO_RETRY: ReadonlySet<string> = new Set(["PAGE_UNREADABLE", "NO_TEXT"]);

/** Whether today's reader could make more of a PDF than version `reader` did. `refusal` is why that one refused it, if it did. */
export function canReadMore(reader: number | null, refusal: string | null): boolean {
  return reader === null || reader < WHOLE_READER || (reader < PDF_READER && refusal !== null && REFUSALS_TO_RETRY.has(refusal));
}

export const isPdf = (fileName: string) => fileExtension(fileName) === "pdf";
