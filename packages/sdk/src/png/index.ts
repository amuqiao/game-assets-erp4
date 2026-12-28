// @erp4/sdk/png (ADR-0027 §5, ADR-0004 「M4 依赖」): PNG decoding and encoding for game `src/server` code, on fast-png.
// fast-png has no inflate limit and does not check chunk order or CRCs before inflating (M4 research: a 1 MB file
// claiming 1×1 inflates 1 GiB), so decoding first walks the chunks itself — IHDR first, sane dimensions, every CRC,
// order, only IHDR / PLTE / tRNS / IDAT / IEND kept — then inflates the IDAT stream with fflate in 16 KB slices, stopping
// as soon as the output passes the exact size IHDR implies. Only a checked, whitelisted file reaches fast-png, which then
// unfilters and de-interlaces it; the result is always RGBA8 (palette, tRNS and 16-bit folded in here, not by fast-png).
// Encoding writes RGBA8 / RGB8 at a fixed zlib level, so the same pixels give the same bytes.
import { crc32 } from "node:zlib";
import { decode, encode } from "fast-png";
import { Unzlib } from "fflate";
import type { RgbaImage } from "./frames.ts";

/** Limits of decoding: larger files and dimensions are refused before anything is inflated. */
export const PNG_LIMITS = {
  /** Width and height, each 1–2048. */
  maxDimension: 2048,
  /** The ceiling a product that declares large images (opaque backgrounds at @3x, ADR-0042 §6) may raise its own limit to. */
  largeDimension: 4096,
  /** The whole file (an RGBA16 2048² image needs about 33.6 MB inflated; its compressed file is smaller). */
  maxFileBytes: 32 * 1024 * 1024,
} as const;

/** The zlib level `encodePng` always uses. */
export const PNG_ENCODE_LEVEL = 6;

/** Compressed IDAT bytes handed to the inflater at a time (ADR-0027 §5). */
const INFLATE_SLICE = 16 * 1024;

export type PngErrorCode =
  | "PNG_TOO_LARGE"
  | "PNG_SIGNATURE"
  | "PNG_TRUNCATED"
  | "PNG_CRC"
  | "PNG_CHUNK_ORDER"
  | "PNG_HEADER"
  | "PNG_UNSUPPORTED"
  | "PNG_DATA";

/** A file `decodePng` refuses: `code` says which check failed, the message says how. */
export class PngError extends Error {
  readonly code: PngErrorCode;
  constructor(code: PngErrorCode, message: string) {
    super(message);
    this.name = "PngError";
    this.code = code;
  }
}

/** What `encodePng` accepts: RGBA8 (4 channels, the default) or RGB8 (3). */
export interface EncodableImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
  readonly channels?: 3 | 4;
  /** Raises the per-side limit (default 2048) up to `PNG_LIMITS.largeDimension`. */
  readonly max_dimension?: number;
}

const SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const KEPT = new Set(["IHDR", "PLTE", "IDAT", "IEND"]);
/** Bit depths allowed per color type (PNG §11.2.2). */
const DEPTHS: Readonly<Record<number, readonly number[]>> = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
};
const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
/** Adam7 passes: x start, y start, x step, y step. */
const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const;

interface Header {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly colorType: number;
  readonly interlaced: boolean;
}

interface Walked {
  readonly header: Header;
  /** The IHDR, PLTE and IDAT chunks as they were (CRCs included), then IEND: what fast-png gets. */
  readonly kept: readonly Uint8Array[];
  /** The concatenated IDAT payloads. */
  readonly idat: Uint8Array;
  readonly palette: Uint8Array | null;
  readonly transparency: Uint8Array | null;
}

const fail = (code: PngErrorCode, message: string): never => {
  throw new PngError(code, message);
};

function readUint32(bytes: Uint8Array, at: number): number {
  return (
    (bytes[at] as number) * 0x1000000 +
    (((bytes[at + 1] as number) << 16) | ((bytes[at + 2] as number) << 8) | (bytes[at + 3] as number))
  );
}

function typeOf(bytes: Uint8Array, at: number): string {
  let type = "";
  for (let i = 0; i < 4; i++) {
    const c = bytes[at + i] as number;
    const letter = (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
    if (!letter) fail("PNG_DATA", "chunk type is not four ASCII letters");
    type += String.fromCharCode(c);
  }
  return type;
}

/** Options of decoding: `max_dimension` raises the per-side limit (default 2048) up to `PNG_LIMITS.largeDimension`. */
export interface PngDecodeOptions {
  readonly max_dimension?: number;
}

function dimensionLimit(requested: number | undefined): number {
  if (requested === undefined) return PNG_LIMITS.maxDimension;
  if (!Number.isInteger(requested) || requested < 1 || requested > PNG_LIMITS.largeDimension)
    throw new RangeError(`max_dimension ${requested} is outside 1–${PNG_LIMITS.largeDimension}`);
  return requested;
}

function parseHeader(data: Uint8Array, max: number): Header {
  if (data.length !== 13) fail("PNG_HEADER", `IHDR has ${data.length} bytes, not 13`);
  const width = readUint32(data, 0);
  const height = readUint32(data, 4);
  const [depth, colorType, compression, filter, interlace] = [data[8], data[9], data[10], data[11], data[12]] as [
    number,
    number,
    number,
    number,
    number,
  ];
  if (width < 1 || width > max || height < 1 || height > max)
    fail("PNG_TOO_LARGE", `${width}×${height} is outside 1–${max} per side`);
  if (!(DEPTHS[colorType]?.includes(depth) ?? false))
    fail("PNG_HEADER", `bit depth ${depth} is not allowed for color type ${colorType}`);
  if (compression !== 0 || filter !== 0) fail("PNG_HEADER", "compression and filter methods must be 0");
  if (interlace !== 0 && interlace !== 1) fail("PNG_HEADER", `interlace method ${interlace} is unknown`);
  // fast-png de-interlaces sub-byte depths wrongly (bytes per pixel rounded up): refused rather than mis-decoded.
  if (interlace === 1 && depth < 8)
    fail("PNG_UNSUPPORTED", `interlaced images with bit depth ${depth} are not supported`);
  return { width, height, depth, colorType, interlaced: interlace === 1 };
}

/** Walks every chunk: signature, CRC, order and which chunks are kept, before a single byte is inflated. */
function walk(bytes: Uint8Array, max: number): Walked {
  if (bytes.length > PNG_LIMITS.maxFileBytes)
    fail("PNG_TOO_LARGE", `the file has ${bytes.length} bytes, more than ${PNG_LIMITS.maxFileBytes}`);
  if (bytes.length < SIGNATURE.length || SIGNATURE.some((b, i) => bytes[i] !== b))
    fail("PNG_SIGNATURE", "not a PNG file");
  let header: Header | null = null;
  const kept: Uint8Array[] = [];
  const idat: Uint8Array[] = [];
  let palette: Uint8Array | null = null;
  let transparency: Uint8Array | null = null;
  let idatDone = false;
  let ended = false;
  let at = SIGNATURE.length;
  while (!ended) {
    if (at + 12 > bytes.length) fail("PNG_TRUNCATED", "the file ends inside a chunk header");
    const length = readUint32(bytes, at);
    if (length > 0x7fffffff || at + 12 + length > bytes.length) fail("PNG_TRUNCATED", "a chunk runs past the file end");
    const type = typeOf(bytes, at + 4);
    const data = bytes.subarray(at + 8, at + 8 + length);
    const stored = readUint32(bytes, at + 8 + length);
    if (crc32(bytes.subarray(at + 4, at + 8 + length)) !== stored) fail("PNG_CRC", `${type} chunk fails its CRC`);
    const raw = bytes.subarray(at, at + 12 + length);
    at += 12 + length;

    if (header === null && type !== "IHDR") fail("PNG_CHUNK_ORDER", `${type} comes before IHDR`);
    if (idat.length > 0 && type !== "IDAT") idatDone = true;
    switch (type) {
      case "IHDR":
        if (header !== null) fail("PNG_CHUNK_ORDER", "a second IHDR");
        header = parseHeader(data, max);
        break;
      case "PLTE":
        if (palette !== null) fail("PNG_CHUNK_ORDER", "a second PLTE");
        if (idat.length > 0) fail("PNG_CHUNK_ORDER", "PLTE comes after IDAT");
        if (transparency !== null) fail("PNG_CHUNK_ORDER", "PLTE comes after tRNS");
        if (header?.colorType === 0 || header?.colorType === 4)
          fail("PNG_DATA", "a grayscale image must not have PLTE");
        if (length === 0 || length % 3 !== 0 || length / 3 > Math.min(256, 2 ** (header?.depth ?? 8)))
          fail("PNG_DATA", `PLTE has ${length} bytes`);
        palette = data;
        break;
      case "tRNS":
        if (transparency !== null) fail("PNG_CHUNK_ORDER", "a second tRNS");
        if (idat.length > 0) fail("PNG_CHUNK_ORDER", "tRNS comes after IDAT");
        transparency = data;
        break;
      case "IDAT":
        if (idatDone) fail("PNG_CHUNK_ORDER", "IDAT chunks are not consecutive");
        idat.push(data);
        break;
      case "IEND":
        if (length !== 0) fail("PNG_DATA", "IEND carries data");
        ended = true;
        break;
      default:
        // A critical chunk (upper-case first letter) we do not understand cannot be skipped (PNG §5.4).
        if (type.charCodeAt(0) < 0x61) fail("PNG_UNSUPPORTED", `critical chunk ${type} is not supported`);
        break;
    }
    if (KEPT.has(type)) kept.push(raw);
  }
  if (at !== bytes.length) fail("PNG_DATA", "bytes follow IEND");
  const h = header as unknown as Header;
  if (idat.length === 0) fail("PNG_DATA", "there is no IDAT");
  if (h.colorType === 3 && palette === null) fail("PNG_DATA", "an indexed image needs PLTE");
  if (transparency !== null) checkTransparency(h, transparency, palette);
  // PLTE is only meaningful (and only passed on) for indexed images; truecolor's suggested palette is dropped.
  const passed = h.colorType === 3 ? kept : kept.filter((chunk) => typeOf(chunk, 4) !== "PLTE");
  return { header: h, kept: passed, idat: concat(idat), palette, transparency };
}

function checkTransparency(header: Header, data: Uint8Array, palette: Uint8Array | null): void {
  const expected: Readonly<Record<number, number>> = { 0: 2, 2: 6 };
  if (header.colorType === 3) {
    if (data.length > (palette?.length ?? 0) / 3) fail("PNG_DATA", "tRNS has more entries than PLTE");
  } else if (expected[header.colorType] === undefined) {
    fail("PNG_DATA", `tRNS is not allowed for color type ${header.colorType}`);
  } else if (data.length !== expected[header.colorType]) fail("PNG_DATA", `tRNS has ${data.length} bytes`);
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Filtered scanline bytes IHDR implies: one filter byte per row of every (Adam7) pass. */
function inflatedSize(header: Header): number {
  const bitsPerPixel = header.depth * (CHANNELS[header.colorType] as number);
  const rows = (width: number, height: number) =>
    width === 0 || height === 0 ? 0 : height * (1 + Math.ceil((width * bitsPerPixel) / 8));
  if (!header.interlaced) return rows(header.width, header.height);
  let total = 0;
  for (const [x0, y0, dx, dy] of ADAM7)
    total += rows(Math.ceil((header.width - x0) / dx), Math.ceil((header.height - y0) / dy));
  return total;
}

/**
 * Inflates `idat` 16 KB of input at a time, counting the output, and stops once it passes `expected` (the bomb guard);
 * the stream must end and produce exactly `expected` bytes. Returns the byte count reached (for tests and messages).
 */
function inflateBounded(idat: Uint8Array, expected: number): number {
  let produced = 0;
  let finished = false;
  const inflater = new Unzlib((chunk, final) => {
    produced += chunk.length;
    if (produced > expected)
      throw new PngError("PNG_TOO_LARGE", `IDAT inflated past the ${expected} bytes IHDR implies (${produced} so far)`);
    if (final) finished = true;
  });
  try {
    for (let offset = 0; offset < idat.length && !finished; offset += INFLATE_SLICE) {
      const end = Math.min(offset + INFLATE_SLICE, idat.length);
      inflater.push(idat.subarray(offset, end), end === idat.length);
    }
  } catch (error) {
    if (error instanceof PngError) throw error;
    fail("PNG_DATA", `IDAT is not a valid zlib stream (${error instanceof Error ? error.message : String(error)})`);
  }
  if (!finished) fail("PNG_TRUNCATED", "the IDAT zlib stream does not end");
  if (produced !== expected) fail("PNG_DATA", `IDAT inflates to ${produced} bytes, IHDR implies ${expected}`);
  return produced;
}

/** One sample of row `y`, sample index `i` (pixel × channels + channel), at the image's bit depth. */
function sampleAt(
  data: Uint8Array | Uint16Array,
  depth: number,
  rowSamples: number,
  rowBytes: number,
  y: number,
  i: number,
): number {
  if (depth === 16 || depth === 8) return data[y * rowSamples + i] as number;
  const bit = i * depth;
  const byte = data[y * rowBytes + (bit >> 3)] as number;
  return (byte >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
}

/** Scales a sample to 8 bits: 16-bit keeps the high byte, sub-byte depths stretch to 0–255. */
function to8(value: number, depth: number): number {
  if (depth === 16) return value >> 8;
  if (depth === 8) return value;
  return Math.round((value * 255) / ((1 << depth) - 1));
}

function readUint16(bytes: Uint8Array, at: number): number {
  return ((bytes[at] as number) << 8) | (bytes[at + 1] as number);
}

/** fast-png's per-sample output (indices for palette images, packed rows below 8 bits) → RGBA8, tRNS applied. */
function toRgba(walked: Walked, data: Uint8Array | Uint16Array): Uint8Array {
  const { width, height, depth, colorType } = walked.header;
  const channels = CHANNELS[colorType] as number;
  const rowSamples = width * channels;
  const rowBytes = Math.ceil((rowSamples * depth) / 8);
  const expected = depth < 8 ? rowBytes * height : rowSamples * height;
  if (data.length !== expected) fail("PNG_DATA", `decoded ${data.length} samples, expected ${expected}`);
  const out = new Uint8Array(width * height * 4);
  const trns = walked.transparency;
  const palette = walked.palette;
  const key =
    trns === null || colorType === 3
      ? null
      : colorType === 0
        ? [readUint16(trns, 0)]
        : [readUint16(trns, 0), readUint16(trns, 2), readUint16(trns, 4)];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const s = (c: number) => sampleAt(data, depth, rowSamples, rowBytes, y, x * channels + c);
      const o = (y * width + x) * 4;
      if (colorType === 3) {
        const index = s(0);
        if (palette === null || index * 3 + 2 >= palette.length)
          fail("PNG_DATA", `palette index ${index} is out of range`);
        const p = palette as Uint8Array;
        out[o] = p[index * 3] as number;
        out[o + 1] = p[index * 3 + 1] as number;
        out[o + 2] = p[index * 3 + 2] as number;
        out[o + 3] = trns !== null && index < trns.length ? (trns[index] as number) : 255;
      } else if (colorType === 0 || colorType === 4) {
        const gray = s(0);
        const v = to8(gray, depth);
        out[o] = v;
        out[o + 1] = v;
        out[o + 2] = v;
        out[o + 3] = colorType === 4 ? to8(s(1), depth) : key !== null && gray === key[0] ? 0 : 255;
      } else {
        const [r, g, b] = [s(0), s(1), s(2)];
        out[o] = to8(r, depth);
        out[o + 1] = to8(g, depth);
        out[o + 2] = to8(b, depth);
        out[o + 3] =
          colorType === 6 ? to8(s(3), depth) : key !== null && r === key[0] && g === key[1] && b === key[2] ? 0 : 255;
      }
    }
  return out;
}

/**
 * Decodes a PNG into RGBA8 after the chunk walk and the bounded inflate; throws `PngError` for anything it refuses
 * (too large, malformed, out of order, CRC mismatch, an inflate bomb, sub-byte interlaced). Ancillary chunks other than
 * tRNS (iCCP, zTXt, iTXt, tEXt, …) are never inflated or read.
 */
export function decodePng(bytes: Uint8Array, options: PngDecodeOptions = {}): RgbaImage {
  const walked = walk(bytes, dimensionLimit(options.max_dimension));
  inflateBounded(walked.idat, inflatedSize(walked.header));
  const checked = concat([SIGNATURE, ...walked.kept]);
  let decoded: ReturnType<typeof decode>;
  try {
    decoded = decode(checked, { checkCrc: true });
  } catch (error) {
    return fail(
      "PNG_DATA",
      `the image data does not decode (${error instanceof Error ? error.message : String(error)})`,
    );
  }
  if (decoded.width !== walked.header.width || decoded.height !== walked.header.height)
    fail("PNG_DATA", "decoded dimensions differ from IHDR");
  const data = decoded.data instanceof Uint8ClampedArray ? new Uint8Array(decoded.data.buffer) : decoded.data;
  return { width: walked.header.width, height: walked.header.height, data: toRgba(walked, data) };
}

/** Encodes RGBA8 (or RGB8 with `channels: 3`) at the fixed level: deterministic, no text or time chunks. */
export function encodePng(image: EncodableImage): Uint8Array {
  const channels = image.channels ?? 4;
  const { width, height, data } = image;
  const max = dimensionLimit(image.max_dimension);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > max || height > max)
    throw new RangeError(`encodePng: ${width}×${height} is outside 1–${max} per side`);
  if (data.length !== width * height * channels)
    throw new RangeError(`encodePng: ${data.length} bytes for ${width}×${height}×${channels}`);
  return encode({ width, height, data, depth: 8, channels }, { zlib: { level: PNG_ENCODE_LEVEL } });
}

export { PngArchiveError, readPngArchive } from "./archive.ts";
export * from "./frames.ts";
export * from "./inspect.ts";
export * from "./lanczos.ts";
export * from "./layers.ts";
export * from "./nine-check.ts";
export * from "./sheet.ts";
