import { fileExtension } from "./upload-validation";

/**
 * The version of what a PDF's text is read with. Raise it when `extract.ts` starts reading something in PDFs it used to
 * miss: the Drive sync then reads PDFs an older version read again, a few per check.
 */
export const PDF_READER = 2;

export const isPdf = (fileName: string) => fileExtension(fileName) === "pdf";
