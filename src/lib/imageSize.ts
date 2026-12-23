/** Pixel size of a PNG, JPEG or WebP, read from the file itself; null when it isn't a readable image. */
export function imageSize(b: Buffer): { width: number; height: number } | null {
  const ok = (width: number, height: number) => (width > 0 && height > 0 ? { width, height } : null);
  try {
    if (b.readUInt32BE(0) === 0x89504e47) return b.toString("latin1", 12, 16) === "IHDR" ? ok(b.readUInt32BE(16), b.readUInt32BE(20)) : null;
    if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") {
      const kind = b.toString("latin1", 12, 16);
      if (kind === "VP8X") return ok(b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1);
      if (kind === "VP8L") {
        const bits = b.readUInt32LE(21);
        return ok((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1);
      }
      return kind === "VP8 " ? ok(b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff) : null;
    }
    if (b.readUInt16BE(0) !== 0xffd8) return null;
    for (let i = 2; i < b.length; ) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1];
      if (marker === 0xff) {
        i++; // padding
        continue;
      }
      // A frame header: SOF0–SOF15, without the three other markers in that range.
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return ok(b.readUInt16BE(i + 7), b.readUInt16BE(i + 5));
      if (marker === 0xd9 || marker === 0xda) return null;
      i += 2 + b.readUInt16BE(i + 2);
    }
  } catch {
    // ran past the end
  }
  return null;
}
