// 单 PNG 交接。此入口同时用于网页和 CLI，不加载 Node 解码器。仅插入元数据，保留原图字节。
const encoder = new TextEncoder();
const keyword = encoder.encode("BeadTrace\0");
const prefix = encoder.encode("BeadTrace\0\0\0\0\0");
const text = new TextDecoder("utf-8", { fatal: true });
const same = (bytes: Uint8Array, start: number, part: Uint8Array) => part.every((b, i) => bytes[start + i] === b);

function checksum(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const b of bytes) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// 完整的像素与块校验交给原件入库、成品验收时的 decodePng。
function scan(png: Uint8Array) {
  if (!same(png, 0, Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10))) throw Error("文件不是 PNG");
  const view = new DataView(png.buffer, png.byteOffset, png.length);
  let trace: { at: number; json: string } | undefined;
  for (let at = 8; at + 12 <= png.length; ) {
    const length = view.getUint32(at);
    const end = at + 12 + length;
    if (end > png.length) throw Error("PNG 数据块被截断");
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    if (type === "IEND" && !length && end === png.length) return { trace, at };
    if (trace) throw Error("来源标记重复或位置错误");
    if (["iTXt", "tEXt", "zTXt"].includes(type) && length >= keyword.length && same(png, at + 8, keyword)) {
      if (
        type !== "iTXt" ||
        length <= prefix.length ||
        length > 16384 + prefix.length ||
        !same(png, at + 8, prefix) ||
        view.getUint32(end - 4) !== checksum(png.subarray(at + 4, end - 4))
      )
        throw Error("PNG 来源标记无效");
      trace = { at, json: text.decode(png.subarray(at + 8 + prefix.length, end - 4)) };
    }
    at = end;
  }
  throw Error("PNG 结构不完整");
}

export function hasPngTrace(png: Uint8Array) {
  return scan(png).trace !== undefined;
}

export function readPngTrace(png: Uint8Array) {
  const { trace, at } = scan(png);
  if (!trace) throw Error("缺少 PNG 来源标记，请使用带来源的原格导出文件");
  const content = new Uint8Array(trace.at + 12);
  content.set(png.subarray(0, trace.at));
  content.set(png.subarray(at), trace.at);
  return { metadata: JSON.parse(trace.json) as unknown, content };
}

export async function sourcePng(png: Uint8Array, id: string, expectedSha256?: string) {
  if (!id || id.length > 96 || id.trim() !== id) throw Error("原件标识无效");
  const bytes = await globalThis.crypto.subtle.digest("SHA-256", new Uint8Array(png));
  const sha256 = Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
  if (expectedSha256 !== undefined && expectedSha256 !== sha256) throw Error("原件内容与登记摘要不一致");
  return attachPngTrace(png, { format: "bead-source@1", source: { id, sha256 }, sha256 });
}

export function attachPngTrace(png: Uint8Array, metadata: Record<string, unknown>) {
  const { trace, at } = scan(png);
  if (trace) throw Error("原件已带来源标记，不能重复添加");
  const json = encoder.encode(JSON.stringify(metadata));
  if (json.length > 16384) throw Error("来源标记过大");
  const size = prefix.length + json.length;
  const out = new Uint8Array(png.length + 12 + size);
  out.set(png.subarray(0, at));
  const view = new DataView(out.buffer);
  view.setUint32(at, size);
  out.set(encoder.encode("iTXt"), at + 4);
  out.set(prefix, at + 8);
  out.set(json, at + 8 + prefix.length);
  view.setUint32(at + 8 + size, checksum(out.subarray(at + 4, at + 8 + size)));
  out.set(png.subarray(at), at + 12 + size);
  return out;
}
