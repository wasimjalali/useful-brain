import { fileExtension } from "./upload-validation";

/**
 * The version of what a PDF's text is read with. Raise it when `extract.ts` starts reading something in PDFs it used to
 * miss: the Drive sync then reads PDFs an older version read again, a few per check. Raise WHOLE_READER with it, unless
 * the new version only helps with PDFs that were refused.
 */
export const PDF_READER = 6;

/**
 * What this version or a later one read isn't read again. Version 3 joins slices and tiles. Version 2 refused most such
 * pages, but read large slices one by one and left small ones out beside typed pages. Those PDFs keep that text until the
 * file changes: version 2 was live without the joining for only a few hours, and reading every live scan again is paid.
 * Version 4 reads 60 pictures a file, not 40: past 40 a file was refused, or a page with a caption kept only that.
 * Version 5 joins tiles drawn with gaps between them. Most such files were refused. One whose tiles were read one by one,
 * without the small ones at its edge, keeps that text like those of version 2.
 * Version 6 reads a picture with a see-through background on white. Where that gave no text, the PDF was refused.
 */
const WHOLE_READER = 2;

/** What those files were refused with: unreadable, or no text when slices are small. */
const REFUSALS_TO_RETRY: ReadonlySet<string> = new Set(["PAGE_UNREADABLE", "NO_TEXT"]);

/** Whether today's reader could make more of a PDF than version `reader` did. `refusal` is why that one refused it, if it did. */
export function canReadMore(reader: number | null, refusal: string | null): boolean {
  return reader === null || reader < WHOLE_READER || (reader < PDF_READER && refusal !== null && REFUSALS_TO_RETRY.has(refusal));
}

export const isPdf = (fileName: string) => fileExtension(fileName) === "pdf";
