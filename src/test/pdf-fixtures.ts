/** Test-only PDF builders, shared by the Node and workerd suites. */

export type ImagePdfOptions = {
  /** Image side in pixels (and page side in points). */
  side?: number;
  /** 8-bit grey, or 1-bit as an office scanner's black-and-white mode writes. */
  bits?: 1 | 8;
  /** A short line of real text, as a slide title or a typed cover sheet, or one for each page by its index. */
  caption?: string | ((page: number) => string);
  /** How many leading pages carry the caption; every page by default. */
  captionPages?: number;
  /** How many trailing pages paint nothing at all (print-layout fillers). */
  blankPages?: number;
  /** The page's side in points. A picture covers its page unless the page is larger, as a logo's does. */
  page?: number;
};

/** A PDF whose pages each paint one grey image, like a scanner makes. Grey pixels are 0x80; 1-bit pages are all black. */
export function imagePdf(pageCount: number, { side = 220, bits = 8, caption, captionPages = pageCount, blankPages = 0, page: sheet = side }: ImagePdfOptions = {}): Uint8Array {
  const objects: string[] = ["<</Type/Catalog/Pages 2 0 R>>", "", "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"];
  const kids: string[] = [];
  const pixels = bits === 8 ? "\x80".repeat(side * side) : "\x00".repeat(Math.ceil(side / 8) * side);
  for (let page = 0; page < pageCount; page += 1) {
    const pageId = objects.length + 1;
    kids.push(`${pageId} 0 R`);
    const text = caption && page < captionPages ? ` BT /F1 10 Tf 4 4 Td (${typeof caption === "function" ? caption(page) : caption}) Tj ET` : "";
    const content = page < pageCount - blankPages ? `q ${side} 0 0 ${side} 0 0 cm /Im0 Do Q${text}` : " ";
    objects.push(
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${sheet} ${sheet}]/Contents ${pageId + 1} 0 R/Resources<</Font<</F1 3 0 R>>/XObject<</Im0 ${pageId + 2} 0 R>>>>>>`,
    );
    objects.push(`<</Length ${content.length}>>stream\n${content}\nendstream`);
    objects.push(
      `<</Type/XObject/Subtype/Image/Width ${side}/Height ${side}/ColorSpace/DeviceGray/BitsPerComponent ${bits}/Length ${pixels.length}>>stream\n${pixels}\nendstream`,
    );
  }
  objects[1] = `<</Type/Pages/Kids[${kids.join(" ")}]/Count ${pageCount}>>`;
  const body = [
    "%PDF-1.4",
    ...objects.map((object, index) => `${index + 1} 0 obj\n${object}\nendobj`),
    `trailer<</Root 1 0 R/Size ${objects.length + 1}>>`,
    "%%EOF",
  ].join("\n");
  return Uint8Array.from(body, (char) => char.charCodeAt(0));
}
