// Reads which characters a WOFF2 font can draw, so that a test can check the
// accents instead of trusting the name of a subset. Only what that needs: the
// table directory, the Brotli stream and the character map (cmap).
import { brotliDecompressSync } from "node:zlib";

const glyfIndex = 10;
const locaIndex = 11;

class Reader {
  offset = 0;
  private readonly view: DataView;

  constructor(view: DataView) {
    this.view = view;
  }

  u8() {
    return this.view.getUint8(this.offset++);
  }
  u16() {
    const value = this.view.getUint16(this.offset);
    this.offset += 2;
    return value;
  }
  u32() {
    const value = this.view.getUint32(this.offset);
    this.offset += 4;
    return value;
  }
  // UIntBase128 from the WOFF2 specification.
  base128() {
    let value = 0;
    for (let i = 0; i < 5; i++) {
      const byte = this.u8();
      value = value * 128 + (byte & 0x7f);
      if ((byte & 0x80) === 0) {
        return value;
      }
    }
    throw new Error("Invalid UIntBase128");
  }
}

function cmapTable(file: Buffer): DataView {
  const reader = new Reader(new DataView(file.buffer, file.byteOffset, file.byteLength));
  if (reader.u32() !== 0x774f4632) {
    throw new Error("Not a WOFF2 file");
  }
  reader.offset = 12;
  const numTables = reader.u16();
  reader.offset = 20;
  const compressedSize = reader.u32();
  reader.offset = 48;

  const tables: { tag: number | string; length: number }[] = [];
  for (let i = 0; i < numTables; i++) {
    const flags = reader.u8();
    const known = flags & 0x3f;
    const tag = known === 0x3f ? reader.u32() : known;
    const originalLength = reader.base128();
    const transform = flags >> 6;
    const glyfOrLoca = tag === glyfIndex || tag === locaIndex;
    const transformed = glyfOrLoca ? transform === 0 : transform !== 0;
    tables.push({ tag, length: transformed ? reader.base128() : originalLength });
  }

  const data = brotliDecompressSync(file.subarray(reader.offset, reader.offset + compressedSize));
  let start = 0;
  for (const table of tables) {
    // cmap is known table 0, and WOFF2 never transforms it.
    if (table.tag === 0) {
      return new DataView(data.buffer, data.byteOffset + start, table.length);
    }
    start += table.length;
  }
  throw new Error("No cmap table");
}

function hasGlyphFormat4(view: DataView, at: number, code: number) {
  const segments = view.getUint16(at + 6) / 2;
  const ends = at + 14;
  const starts = ends + segments * 2 + 2;
  const deltas = starts + segments * 2;
  const rangeOffsets = deltas + segments * 2;
  for (let i = 0; i < segments; i++) {
    const end = view.getUint16(ends + i * 2);
    const start = view.getUint16(starts + i * 2);
    if (code < start || code > end) {
      continue;
    }
    const delta = view.getUint16(deltas + i * 2);
    const rangeOffset = view.getUint16(rangeOffsets + i * 2);
    if (rangeOffset === 0) {
      return ((code + delta) & 0xffff) !== 0;
    }
    const glyph = view.getUint16(rangeOffsets + i * 2 + rangeOffset + (code - start) * 2);
    return glyph !== 0 && ((glyph + delta) & 0xffff) !== 0;
  }
  return false;
}

function hasGlyphFormat12(view: DataView, at: number, code: number) {
  const groups = view.getUint32(at + 12);
  for (let i = 0; i < groups; i++) {
    const group = at + 16 + i * 12;
    if (code >= view.getUint32(group) && code <= view.getUint32(group + 4)) {
      return view.getUint32(group + 8) + (code - view.getUint32(group)) !== 0;
    }
  }
  return false;
}

// Returns a function that tells whether the font has a glyph for a character.
export function glyphsOf(file: Buffer): (character: string) => boolean {
  const view = cmapTable(file);
  const count = view.getUint16(2);
  const subtables = new Map<string, number>();
  for (let i = 0; i < count; i++) {
    const record = 4 + i * 8;
    const key = `${String(view.getUint16(record))}/${String(view.getUint16(record + 2))}`;
    subtables.set(key, view.getUint32(record + 4));
  }

  // Windows Unicode, full range first, then the basic plane.
  for (const key of ["3/10", "0/4", "3/1", "0/3"]) {
    const at = subtables.get(key);
    if (at === undefined) {
      continue;
    }
    const format = view.getUint16(at);
    if (format === 12) {
      return (character) => hasGlyphFormat12(view, at, character.codePointAt(0) ?? 0);
    }
    if (format === 4) {
      return (character) => hasGlyphFormat4(view, at, character.codePointAt(0) ?? 0);
    }
  }
  throw new Error("No Unicode character map");
}
