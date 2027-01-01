/**
 * One picture as a one-page PDF, for the OCR plugin, which only takes PDFs. The picture's own compressed data goes in as
 * it is: a JPEG file whole, a PNG's pixels with the PNG filter a PDF also knows. So the plugin sees the same picture.
 */
export function pictureAsPdf(bytes: Buffer): Buffer {
  const { width, height, channels, filter, data } = bytes[0] === 0xff ? jpeg(bytes) : png(bytes);
  const colour = channels === 1 ? "/DeviceGray" : "/DeviceRGB";
  const page = `q ${width} 0 0 ${height} 0 0 cm /P Do Q`;
  const objects: Array<Array<string | Buffer>> = [
    ["<< /Type /Catalog /Pages 2 0 R >>"],
    ["<< /Type /Pages /Kids [3 0 R] /Count 1 >>"],
    [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /P 5 0 R >> >> /Contents 4 0 R >>`],
    [`<< /Length ${page.length} >>\nstream\n${page}\nendstream`],
    [`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /BitsPerComponent 8 /ColorSpace ${colour} ${filter} /Length ${data.length} >>\nstream\n`, data, "\nendstream"],
  ];
  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n")];
  const offsets: number[] = [];
  const length = () => parts.reduce((total, part) => total + part.length, 0);
  objects.forEach((object, index) => {
    offsets.push(length());
    for (const part of [`${index + 1} 0 obj\n`, ...object, "\nendobj\n"]) parts.push(Buffer.from(part as string));
  });
  const start = length();
  const entries = offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`));
  return Buffer.concat(parts);
}

type Pixels = { width: number; height: number; channels: number; filter: string; data: Buffer };

function jpeg(bytes: Buffer): Pixels {
  for (let at = 2; at + 9 < bytes.length; at += 2 + bytes.readUInt16BE(at + 2)) {
    const marker = bytes[at + 1];
    // A frame header, which holds the size: C0 to CF without the three that aren't one.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7), channels: bytes[at + 9], filter: "/Filter /DCTDecode", data: bytes };
    }
  }
  throw new Error("a JPEG without a frame header");
}

function png(bytes: Buffer): Pixels {
  const [width, height] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  const [depth, kind, , , interlaced] = bytes.subarray(24, 29);
  if (depth !== 8 || (kind !== 0 && kind !== 2) || interlaced !== 0) throw new Error("only plain 8-bit grey and colour PNGs fit in");
  const channels = kind === 0 ? 1 : 3;
  const data: Buffer[] = [];
  for (let at = 8; at < bytes.length; at += 12 + bytes.readUInt32BE(at)) {
    if (bytes.toString("latin1", at + 4, at + 8) === "IDAT") data.push(bytes.subarray(at + 8, at + 8 + bytes.readUInt32BE(at)));
  }
  return { width, height, channels, filter: `/Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors ${channels} /BitsPerComponent 8 /Columns ${width} >>`, data: Buffer.concat(data) };
}
