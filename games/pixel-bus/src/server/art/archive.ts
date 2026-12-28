import { PngArchiveError, readPngArchive } from "@erp4/sdk/png";
import { ARCHIVE_BYTES } from "../../shared/artwork/limits.ts";
import { ART_TITLE_MAX } from "../job-schemas.ts";

/** 单张上限（PNG 字节）：成品每格一像素，正常只有几 KB。 */
export const IMPORT_PNG_MAX = ARCHIVE_BYTES;
export const BASE64_MAX = Math.ceil(IMPORT_PNG_MAX / 3) * 4;
/** 一批至多几张。 */
export const IMPORT_BATCH_MAX = 50;

export function unpackPictures(archive: string) {
  const bytes = Buffer.from(archive, "base64");
  if (bytes.toString("base64") !== archive) throw new PngArchiveError("ZIP 编码无效");
  return readPngArchive(bytes, { maxFiles: IMPORT_BATCH_MAX, maxBytes: IMPORT_PNG_MAX }).map(({ name, bytes }) => {
    const stem = name.slice(0, -4).normalize("NFC");
    const title = stem.replace(/--[a-z][a-z0-9_-]*$/, "").trim();
    if (!title || title.length > ART_TITLE_MAX)
      throw new PngArchiveError(`${name}：画作名称须为 1–${ART_TITLE_MAX} 个字符`);
    return { name, title, image: Buffer.from(bytes).toString("base64") };
  });
}
