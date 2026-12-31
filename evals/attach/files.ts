import sharp from "sharp";

import type { EvalFile } from "./cases";
import { docx } from "./docx";
import { scannedPage, scannedPdf, typedPdf } from "./pdf";
import { PICTURES } from "./pictures";

/** The file as the person would add it. */
export async function bytesOf(file: EvalFile): Promise<Uint8Array> {
  if ("picture" in file) return new Uint8Array(await sharp(Buffer.from(PICTURES[file.picture])).png().toBuffer());
  if (file.isScan) {
    const { data, info } = await sharp(Buffer.from(scannedPage(file.paragraphs))).toColourspace("b-w").jpeg({ quality: 80 }).toBuffer({ resolveWithObject: true });
    return scannedPdf(new Uint8Array(data), info.width, info.height);
  }
  return file.name.endsWith(".pdf") ? typedPdf(file.paragraphs) : docx(file.paragraphs);
}
