// Rules of the item export (I10; ADR-0040 §2.3, ADR-0014 §6): the 512 MB bound judged on stored sizes before any byte
// is read, one ZIP entry per item at the root named `<item_id>.<extension>`, and the compression level by media type.
// Pure: the use case reads the rows and the bytes, packs the ZIP on the thread pool and writes the Job file.

/** The most an item export may read into memory (the album export's bound, ADR-0026 §5). */
export const ITEM_EXPORT_MAX_BYTES = 512 * 1024 * 1024;

/** The Job file's name: fixed, so the same items always give the same file. */
export const ITEM_EXPORT_FILE = "items.zip";

/** Bytes the export reads: each distinct stored file once. */
export function exportBytes(files: readonly { readonly sha256: string; readonly size_bytes: number }[]): number {
  return [...new Map(files.map((f) => [f.sha256, f.size_bytes])).values()].reduce((sum, n) => sum + n, 0);
}

/** Media already compressed are stored as they are (level 0); everything else is deflated at level 6. */
const STORED = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "audio/mpeg", "application/zip"]);

export function levelOf(mediaType: string): 0 | 6 {
  return STORED.has(mediaType) ? 0 : 6;
}

/** The entry of an item's original: `<item_id>.<extension>`. */
export function entryPath(itemId: string, extension: string): string {
  return `${itemId}.${extension}`;
}
