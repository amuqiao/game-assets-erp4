// @erp4/sdk/png: the chunk walk and bounded inflate in front of fast-png (ADR-0027 §5), RGBA8 output for every color
// type, and deterministic encoding. Test files are assembled chunk by chunk so order, CRC and payload are explicit.
import { constants, crc32, deflateRawSync, deflateSync } from "node:zlib";
import { encode } from "fast-png";
import { describe, expect, test } from "vitest";
import { decodePng, encodePng, PNG_LIMITS, PngError } from "../../src/png/index.ts";

const SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

function u32(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value);
  return out;
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  return Uint8Array.from(Buffer.concat(parts));
}

function chunk(type: string, data: Uint8Array = new Uint8Array(0), options: { badCrc?: boolean } = {}): Uint8Array {
  const typed = concat([new TextEncoder().encode(type), data]);
  const crc = crc32(typed) ^ (options.badCrc === true ? 1 : 0);
  return concat([u32(data.length), typed, u32(crc >>> 0)]);
}

function ihdr(width: number, height: number, depth = 8, colorType = 6, interlace = 0): Uint8Array {
  return chunk("IHDR", concat([u32(width), u32(height), Uint8Array.of(depth, colorType, 0, 0, interlace)]));
}

const png = (...chunks: Uint8Array[]) => concat([SIGNATURE, ...chunks]);

/** Scanlines with filter byte 0 in front of each row. */
function scanlines(rows: readonly (readonly number[])[]): Uint8Array {
  return Uint8Array.from(rows.flatMap((row) => [0, ...row]));
}

const idat = (raw: Uint8Array) => chunk("IDAT", Uint8Array.from(deflateSync(raw)));

function refusal(bytes: Uint8Array): PngError {
  try {
    decodePng(bytes);
  } catch (error) {
    if (error instanceof PngError) return error;
    throw error;
  }
  throw new Error("decodePng accepted the file");
}

/**
 * A zlib stream inflating to `blocks × 16 MiB` of zeros: one 16 MiB block deflated with a sync flush (non-final,
 * byte-aligned, so it can be repeated), repeated, then an empty final stored block.
 */
function zeroBomb(blocks: number): Uint8Array {
  const block = deflateRawSync(new Uint8Array(16 * 1024 * 1024), { finishFlush: constants.Z_SYNC_FLUSH });
  const parts: Uint8Array[] = [Uint8Array.of(0x78, 0x9c)];
  for (let i = 0; i < blocks; i++) parts.push(block);
  parts.push(Uint8Array.of(0x01, 0x00, 0x00, 0xff, 0xff), u32(1));
  return concat(parts);
}

describe("decodePng: accepted files become RGBA8", () => {
  test("RGBA8 round-trips through encodePng", () => {
    const data = Uint8Array.from([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0, 9, 8, 7, 6]);
    const image = decodePng(encodePng({ width: 2, height: 2, data }));
    expect(image).toEqual({ width: 2, height: 2, data });
  });

  test("RGB8 gains an opaque alpha", () => {
    const image = decodePng(encodePng({ width: 2, height: 1, data: Uint8Array.of(1, 2, 3, 4, 5, 6), channels: 3 }));
    expect([...image.data]).toEqual([1, 2, 3, 255, 4, 5, 6, 255]);
  });

  test("16-bit keeps the high byte", () => {
    const data = Uint16Array.of(0xffff, 0x8000, 0x0100, 0xff00, 0x00ff, 0x1234, 0xabcd, 0x7fff);
    const bytes = encode({ width: 2, height: 1, data, depth: 16, channels: 4 });
    expect([...decodePng(bytes).data]).toEqual([0xff, 0x80, 0x01, 0xff, 0x00, 0x12, 0xab, 0x7f]);
  });

  test("a palette is expanded and tRNS gives the palette entries their alpha", () => {
    const palette = Uint8Array.of(10, 20, 30, 40, 50, 60, 70, 80, 90);
    const bytes = png(
      ihdr(3, 1, 8, 3),
      chunk("PLTE", palette),
      chunk("tRNS", Uint8Array.of(0, 128)),
      idat(scanlines([[2, 1, 0]])),
      chunk("IEND"),
    );
    expect([...decodePng(bytes).data]).toEqual([70, 80, 90, 255, 40, 50, 60, 128, 10, 20, 30, 0]);
  });

  test("a 2-bit palette unpacks four pixels per byte", () => {
    const palette = Uint8Array.of(0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255);
    // Indices 3, 2, 1, 0, 1 → 0b11100100, 0b01000000.
    const bytes = png(
      ihdr(5, 1, 2, 3),
      chunk("PLTE", palette),
      idat(scanlines([[0b11100100, 0b01000000]])),
      chunk("IEND"),
    );
    expect([...decodePng(bytes).data]).toEqual([
      0, 0, 255, 255, 0, 255, 0, 255, 255, 0, 0, 255, 0, 0, 0, 255, 255, 0, 0, 255,
    ]);
  });

  test("grayscale tRNS makes the matching value transparent; sub-byte gray stretches to 0–255", () => {
    const gray = png(ihdr(2, 1, 8, 0), chunk("tRNS", Uint8Array.of(0, 7)), idat(scanlines([[7, 8]])), chunk("IEND"));
    expect([...decodePng(gray).data]).toEqual([7, 7, 7, 0, 8, 8, 8, 255]);
    const oneBit = png(ihdr(3, 1, 1, 0), idat(scanlines([[0b10100000]])), chunk("IEND"));
    expect([...decodePng(oneBit).data]).toEqual([255, 255, 255, 255, 0, 0, 0, 255, 255, 255, 255, 255]);
  });

  test("RGB tRNS works on images with fewer than three pixels (a fast-png defect avoided)", () => {
    const bytes = png(
      ihdr(1, 1, 8, 2),
      chunk("tRNS", Uint8Array.of(0, 1, 0, 2, 0, 3)),
      idat(scanlines([[1, 2, 3]])),
      chunk("IEND"),
    );
    expect([...decodePng(bytes).data]).toEqual([1, 2, 3, 0]);
  });

  test("8-bit Adam7 interlacing decodes", () => {
    const data = Uint8Array.from({ length: 9 * 9 * 4 }, (_, i) => (i * 37) % 256);
    const bytes = encode({ width: 9, height: 9, data, depth: 8, channels: 4 }, { interlace: "Adam7" });
    expect(decodePng(bytes).data).toEqual(data);
  });

  test("several IDAT chunks are joined; ancillary chunks are skipped unread", () => {
    const raw = deflateSync(scanlines([[1, 2, 3, 4]]));
    const bytes = png(
      ihdr(1, 1),
      chunk("tEXt", new TextEncoder().encode("Comment\0hello")),
      chunk("IDAT", Uint8Array.from(raw.subarray(0, 3))),
      chunk("IDAT", Uint8Array.from(raw.subarray(3))),
      chunk("IEND"),
    );
    expect([...decodePng(bytes).data]).toEqual([1, 2, 3, 4]);
  });

  test("an iCCP bomb is never inflated", () => {
    const profile = deflateSync(new Uint8Array(64 * 1024 * 1024));
    const bytes = png(
      ihdr(1, 1),
      chunk("iCCP", concat([new TextEncoder().encode("bomb\0"), Uint8Array.of(0), Uint8Array.from(profile)])),
      idat(scanlines([[5, 6, 7, 8]])),
      chunk("IEND"),
    );
    expect([...decodePng(bytes).data]).toEqual([5, 6, 7, 8]);
  });
});

describe("decodePng: refused files", () => {
  test("a PNG bomb (1 MB file, IHDR 1×1, IDAT inflating 1 GiB) stops near the size IHDR implies", () => {
    const stream = zeroBomb(64);
    expect(stream.length).toBeGreaterThan(900_000);
    expect(stream.length).toBeLessThan(1_200_000);
    const error = refusal(png(ihdr(1, 1), chunk("IDAT", stream), chunk("IEND")));
    expect(error.code).toBe("PNG_TOO_LARGE");
    // IHDR implies 5 bytes; one 16 KB input slice may inflate up to ~16 MiB before the count is checked.
    const reached = Number(/\((\d+) so far\)/.exec(error.message)?.[1]);
    expect(reached).toBeGreaterThan(5);
    expect(reached).toBeLessThanOrEqual(17 * 1024 * 1024);
  });

  test("dimensions are checked before anything is inflated", () => {
    expect(refusal(png(ihdr(100_000, 100_000), idat(new Uint8Array(1)), chunk("IEND"))).code).toBe("PNG_TOO_LARGE");
    expect(refusal(png(ihdr(PNG_LIMITS.maxDimension + 1, 1), idat(new Uint8Array(1)), chunk("IEND"))).code).toBe(
      "PNG_TOO_LARGE",
    );
    expect(refusal(png(ihdr(0, 1), idat(new Uint8Array(1)), chunk("IEND"))).code).toBe("PNG_TOO_LARGE");
  });

  test("chunk order: IHDR first, PLTE before IDAT, IDAT consecutive", () => {
    const pixel = idat(scanlines([[1, 2, 3, 4]]));
    expect(refusal(png(pixel, ihdr(1, 1), chunk("IEND"))).code).toBe("PNG_CHUNK_ORDER");
    const split = deflateSync(scanlines([[1, 2, 3, 4]]));
    const apart = png(
      ihdr(1, 1),
      chunk("IDAT", Uint8Array.from(split.subarray(0, 4))),
      chunk("tEXt", new TextEncoder().encode("k\0v")),
      chunk("IDAT", Uint8Array.from(split.subarray(4))),
      chunk("IEND"),
    );
    expect(refusal(apart).code).toBe("PNG_CHUNK_ORDER");
    const late = png(ihdr(1, 1, 8, 3), idat(scanlines([[0]])), chunk("PLTE", Uint8Array.of(1, 2, 3)), chunk("IEND"));
    expect(refusal(late).code).toBe("PNG_CHUNK_ORDER");
  });

  test("a CRC mismatch in any chunk is refused", () => {
    const bad = png(
      ihdr(1, 1),
      chunk("IDAT", Uint8Array.from(deflateSync(scanlines([[1, 2, 3, 4]]))), { badCrc: true }),
    );
    expect(refusal(concat([bad, chunk("IEND")])).code).toBe("PNG_CRC");
    const badAncillary = png(
      ihdr(1, 1),
      chunk("tEXt", Uint8Array.of(1), { badCrc: true }),
      idat(scanlines([[1, 2, 3, 4]])),
      chunk("IEND"),
    );
    expect(refusal(badAncillary).code).toBe("PNG_CRC");
  });

  test("short or long image data is refused", () => {
    expect(refusal(png(ihdr(2, 1), idat(scanlines([[1, 2, 3, 4]])), chunk("IEND"))).code).toBe("PNG_DATA");
    expect(
      refusal(
        png(
          ihdr(1, 1),
          idat(
            scanlines([
              [1, 2, 3, 4],
              [5, 6, 7, 8],
            ]),
          ),
          chunk("IEND"),
        ),
      ).code,
    ).toBe("PNG_TOO_LARGE");
  });

  test("sub-byte interlaced images are refused (fast-png decodes them wrongly)", () => {
    expect(refusal(png(ihdr(4, 4, 1, 0, 1), idat(new Uint8Array(8)), chunk("IEND"))).code).toBe("PNG_UNSUPPORTED");
  });

  test("malformed headers, missing pieces and trailing bytes are refused", () => {
    const pixel = idat(scanlines([[1, 2, 3, 4]]));
    expect(refusal(Uint8Array.of(1, 2, 3)).code).toBe("PNG_SIGNATURE");
    expect(refusal(png(ihdr(1, 1, 4, 6), pixel, chunk("IEND"))).code).toBe("PNG_HEADER");
    expect(refusal(png(ihdr(1, 1), chunk("IEND"))).code).toBe("PNG_DATA");
    expect(refusal(png(ihdr(1, 1), pixel)).code).toBe("PNG_TRUNCATED");
    expect(refusal(concat([png(ihdr(1, 1), pixel, chunk("IEND")), Uint8Array.of(0)])).code).toBe("PNG_DATA");
    expect(refusal(png(ihdr(1, 1, 8, 3), idat(scanlines([[0]])), chunk("IEND"))).code).toBe("PNG_DATA");
    expect(refusal(png(ihdr(1, 1), chunk("ABCD", Uint8Array.of(1)), pixel, chunk("IEND"))).code).toBe(
      "PNG_UNSUPPORTED",
    );
    expect(refusal(png(ihdr(1, 1), chunk("tRNS", Uint8Array.of(0, 1)), pixel, chunk("IEND"))).code).toBe("PNG_DATA");
  });
});

describe("encodePng", () => {
  test("is deterministic: the same pixels give the same bytes", () => {
    const data = Uint8Array.from({ length: 64 * 64 * 4 }, (_, i) => (i * 13) % 251);
    const a = encodePng({ width: 64, height: 64, data });
    const b = encodePng({ width: 64, height: 64, data: Uint8Array.from(data) });
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    // Only IHDR, IDAT and IEND: no time or text chunks.
    expect(new TextDecoder("latin1").decode(a)).not.toMatch(/tIME|tEXt|zTXt|iTXt/);
  });

  test("checks dimensions and data length", () => {
    expect(() => encodePng({ width: 2, height: 2, data: new Uint8Array(15) })).toThrow(RangeError);
    expect(() => encodePng({ width: 0, height: 2, data: new Uint8Array(0) })).toThrow(RangeError);
  });
});
