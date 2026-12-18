// Download names (ADR-0018 §2): 「件-<名称>-<短码>.<扩展名>」, the name being the item's title with characters file
// systems refuse replaced, the short code the id's last 6 characters, the extension from the media type.
import { create } from "content-disposition";

/** Extensions of the media types products declare; any other type downloads as `.bin`. */
const EXTENSIONS: Readonly<Record<string, string>> = {
  "text/plain": "txt",
  "text/csv": "csv",
  "text/markdown": "md",
  "application/json": "json",
  "model/gltf-binary": "glb",
  "application/vnd.erp4.report+json": "json",
  "application/zip": "zip",
  "application/pdf": "pdf",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
};

export function extensionOf(mediaType: string): string {
  return EXTENSIONS[mediaType] ?? "bin";
}

/** Characters Windows, macOS or Linux refuse in a file name, and control characters. */
const UNSAFE = /[\\/:*?"<>|\p{Cc}]/gu;

export function downloadName(title: string, itemId: string, mediaType: string, kind: "content" | "report"): string {
  const name = title.replace(UNSAFE, "_").trim() || "未命名";
  const suffix = kind === "report" ? "-报告" : "";
  return `件-${name}${suffix}-${itemId.slice(-6)}.${extensionOf(mediaType)}`;
}

/** `Content-Disposition` with an ASCII fallback and the UTF-8 name (RFC 6266, RFC 8187), built by `content-disposition`. */
export function contentDisposition(fileName: string, itemId: string, mediaType: string): string {
  return create(fileName, { type: "inline", fallback: `item-${itemId.slice(-6)}.${extensionOf(mediaType)}` });
}
