/** Test-only PDF builders, shared by the Node and workerd suites. */

/** A PDF whose pages are only an 8-bit grey image each, like a scanner makes. */
export function imagePdf(pageCount: number, side = 220): Uint8Array {
  const objects: string[] = ["<</Type/Catalog/Pages 2 0 R>>", ""];
  const kids: string[] = [];
  const pixels = "\x80".repeat(side * side);
  for (let page = 0; page < pageCount; page += 1) {
    const pageId = objects.length + 1;
    kids.push(`${pageId} 0 R`);
    const content = `q ${side} 0 0 ${side} 0 0 cm /Im0 Do Q`;
    objects.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${side} ${side}]/Contents ${pageId + 1} 0 R/Resources<</XObject<</Im0 ${pageId + 2} 0 R>>>>>>`);
    objects.push(`<</Length ${content.length}>>stream\n${content}\nendstream`);
    objects.push(`<</Type/XObject/Subtype/Image/Width ${side}/Height ${side}/ColorSpace/DeviceGray/BitsPerComponent 8/Length ${pixels.length}>>stream\n${pixels}\nendstream`);
  }
  objects[1] = `<</Type/Pages/Kids[${kids.join(" ")}]/Count ${pageCount}>>`;
  const body = ["%PDF-1.4", ...objects.map((object, index) => `${index + 1} 0 obj\n${object}\nendobj`), `trailer<</Root 1 0 R/Size ${objects.length + 1}>>`, "%%EOF"].join("\n");
  return Uint8Array.from(body, (char) => char.charCodeAt(0));
}
