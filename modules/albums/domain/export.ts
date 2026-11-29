// Export rules (ADR-0026 §5): the 512 MB bound judged on stored sizes before any byte is read, the generic ZIP's
// manifest (album, slots → cells → item in album order) written as canonical JSON, and the download's file name. Pure:
// the use case reads the snapshot and the bytes, packs the ZIP and writes the Job file.

/** The most an export may read into memory (ADR-0026 §5, agent 裁决 M3 审查). */
export const EXPORT_MAX_BYTES = 512 * 1024 * 1024;

/** The platform's generic exporter (ADR-0026 §5): manifest + originals. */
export const GENERIC_FORMAT = "zip";

/** Bytes the export would read: each distinct stored file once (cells' items and their direct sources). */
export function exportBytes(files: readonly { readonly sha256: string; readonly size_bytes: number }[]): number {
  return [...new Map(files.map((f) => [f.sha256, f.size_bytes])).values()].reduce((sum, n) => sum + n, 0);
}

/**
 * JSON with object keys sorted at every level and two-space indentation, ending with a newline: the same value always
 * gives the same bytes, whatever order its keys were built in. `undefined` members are dropped like JSON.stringify.
 */
export function canonicalJson(value: unknown): string {
  const sorted = (v: unknown): unknown => {
    if (v === null || typeof v !== "object") return v;
    if (Array.isArray(v)) return v.map(sorted);
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        .filter(([, member]) => member !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, member]) => [key, sorted(member)]),
    );
  };
  return `${JSON.stringify(sorted(value), null, 2)}\n`;
}

/**
 * The base of the download's file name from the album name: one path segment of at most 100 characters — `/`, `\`,
 * `.` and control characters become `_`, so the name can never form `..` or a second extension.
 */
export function fileBase(albumName: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is replaced.
  const base = [...albumName.replace(/[/\\.\u0000-\u001f\u007f-\u009f]/gu, "_")].slice(0, 100).join("");
  return base === "" ? "album" : base;
}

export interface ManifestItem {
  readonly item_id: string;
  readonly product: string;
  readonly title: string;
  readonly grade: string;
  readonly recommended: boolean;
  readonly attributes: Readonly<Record<string, unknown>>;
  readonly sha256: string;
  readonly media_type: string;
  readonly size_bytes: number;
}

export interface ManifestInput {
  readonly album: {
    readonly id: string;
    readonly name: string;
    readonly revision: number;
    readonly published_at: string;
  };
  readonly slots: readonly {
    readonly slot_id: string;
    readonly name: string;
    readonly cells: readonly { readonly cell_id: string; readonly item: ManifestItem }[];
  }[];
}

/** The ZIP entry of an item's original: `items/<item_id>.<extension>`. */
export function originalPath(itemId: string, extension: string): string {
  return `items/${itemId}.${extension}`;
}

/** The generic manifest: album, then slots in order with their index, cells in order, each item with its file. */
export function manifestOf(input: ManifestInput, extensionOf: (mediaType: string) => string) {
  return {
    format: "erp4.album/1",
    album: input.album,
    slots: input.slots.map((slot, index) => ({
      index,
      slot_id: slot.slot_id,
      name: slot.name,
      cells: slot.cells.map((cell) => ({
        cell_id: cell.cell_id,
        item: { ...cell.item, file: originalPath(cell.item.item_id, extensionOf(cell.item.media_type)) },
      })),
    })),
  };
}
