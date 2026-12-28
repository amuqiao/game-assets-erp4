import { crc32 } from "node:zlib";
import { unzipSync } from "fflate";
import { exportFileProblems } from "../files.ts";

export class PngArchiveError extends Error {}

/** 只接收单卷、无注释的普通 ZIP。fflate 按目录解包，filter 在分配输出前限额。
 * 库不校验 CRC 或重名，因此在条目写入结果对象前读取目录校验值并核对本地文件名。
 * 全程只在内存读取，PNG 内容仍由调用方按原有单件合同校验。 */
export function readPngArchive(bytes: Uint8Array, limits: { maxBytes: number; maxFiles: number }) {
  const invalid = "需要普通 PNG ZIP，不能加密、分卷或添加注释";
  const end = bytes.length - 22;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);
  if (end < 0 || bytes.length > limits.maxBytes || u32(end) !== 0x06054b50 || u32(end + 4) !== 0 || u16(end + 20) !== 0)
    throw new PngArchiveError(invalid);
  const count = u16(end + 10);
  if (!count || count > limits.maxFiles || u16(end + 8) !== count)
    throw new PngArchiveError(`每包须有 1–${limits.maxFiles} 张 PNG`);
  let offset = u32(end + 16);
  const start = offset;
  if (start + u32(end + 12) !== end || (end >= 20 && u32(end - 20) === 0x07064b50)) throw new PngArchiveError(invalid);
  const entries = new Map<string, { name: string; size: number; crc: number }>();
  let total = 0;
  try {
    const files = unzipSync(bytes, {
      filter: ({ name, originalSize, size, compression }) => {
        const problem = exportFileProblems([{ name, media_type: "image/png" }])[0];
        if (problem || name.includes(":") || name.startsWith("."))
          throw new PngArchiveError(`ZIP 根目录只接受 PNG：${name.slice(0, 128)}`);
        const key = name.normalize("NFC").toLowerCase();
        if (entries.has(key)) throw new PngArchiveError(`重复文件名：${name}`);
        total += originalSize;
        if (
          !originalSize ||
          total > limits.maxBytes ||
          size > limits.maxBytes ||
          (compression === 0 && size !== originalSize)
        )
          throw new PngArchiveError(`${name}：文件为空或解包大小超限`);
        const local = u32(offset + 42);
        const length = u16(offset + 28);
        if (
          u32(offset) !== 0x02014b50 ||
          u32(local) !== 0x04034b50 ||
          u16(offset + 8) & 1 ||
          u16(local + 6) !== u16(offset + 8) ||
          u16(local + 8) !== compression ||
          u16(local + 26) !== length ||
          local + 30 + length + u16(local + 28) + size > start ||
          !bytes.subarray(local + 30, local + 30 + length).every((v, i) => v === bytes[offset + 46 + i])
        )
          throw new PngArchiveError(invalid);
        entries.set(key, { name, size: originalSize, crc: u32(offset + 16) });
        offset += 46 + length + u16(offset + 30) + u16(offset + 32);
        return true;
      },
    });
    if (entries.size !== count || offset !== end) throw new PngArchiveError(invalid);
    return Array.from(entries.values(), ({ name, size, crc }) => {
      const data = files[name];
      if (!data || data.length !== size || crc32(data) !== crc) throw new PngArchiveError(`${name}：ZIP 校验失败`);
      return { name, bytes: data };
    });
  } catch (error) {
    if (error instanceof PngArchiveError) throw error;
    throw new PngArchiveError("ZIP 损坏或压缩格式不受支持", { cause: error });
  }
}
