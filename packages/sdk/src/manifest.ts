// The two contracts between a game repository and ERP4 (ADR-0042 §10): the slot manifest a game uploads (A20) and the
// `pack.json` a delivery exporter writes into every pack. Pure functions: the digest of a manifest, and the `pack.json`
// of an export snapshot. Not the same canonical JSON as the generic ZIP's manifest (`modules/albums/domain/export.ts`,
// indented): this one is compact, because the digest is a contract with the game's tooling.
import { createHash } from "node:crypto";
import type { AttributeValues } from "./attributes.ts";
import type { ExportFile, ExportSnapshot } from "./operators.ts";

export const SLOT_MANIFEST_FORMAT = "erp4.slot-manifest/1";
export const PACK_FORMAT = "erp4.pack/1";
export const PACK_FILE_NAME = "pack.json";

/** The characters of a pack key (`<skin>.art`, `promo.<platform>`): lower-case letters, digits and `. _ -`, ≤ 64. */
export const PACK_KEY = /^[a-z0-9][a-z0-9._-]{0,63}$/;
/** A slot name: one segment without `/`, `\`, `..` or control characters, at most 80 characters. */
export const SLOT_NAME_MAX = 80;

export interface ManifestSlot {
  readonly name: string;
  readonly renamed_from?: string;
  readonly product_id: string;
  readonly title?: string;
  readonly brief?: string;
  /** Which object of the game the slot is for (default: `name`); ERP4 never parses `name` (ADR-0044 §7). */
  readonly target?: string;
  /** The part name of a multi-file assembly (default: none). */
  readonly part?: string | null;
  /** The rotation number within `(target, part)`, from 1 (default 1). */
  readonly variant?: number;
  readonly spec: Readonly<Record<string, unknown>>;
}

/** What a game uploads for one pack. */
export interface SlotManifest {
  readonly format: typeof SLOT_MANIFEST_FORMAT;
  readonly game_id: string;
  readonly pack: string;
  readonly slots: readonly ManifestSlot[];
}

/**
 * JSON with the keys of every object sorted, no whitespace and no trailing newline; `undefined` members are dropped
 * like JSON.stringify does. The same value always gives the same text, whatever order its keys were built in.
 */
export function canonicalJson(value: unknown, space?: number): string {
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
  return JSON.stringify(sorted(value), null, space);
}

/** A slot with the members that only say the default left out: `target` equal to `name`, `part` null, `variant` 1. */
function withoutDefaults(slot: ManifestSlot): ManifestSlot {
  const { target, part, variant, ...rest } = slot;
  return {
    ...rest,
    ...(target === undefined || target === slot.name ? {} : { target }),
    ...(part === undefined || part === null ? {} : { part }),
    ...(variant === undefined || variant === 1 ? {} : { variant }),
  };
}

/**
 * SHA-256 (hex) of the compact canonical JSON of `{ format, game_id, pack, slots }`; the slot order is the manifest's.
 * Members that spell out a default (`target` = `name`, `part` null, `variant` 1) are left out first, so writing them
 * does not change the digest (ADR-0044 §7).
 */
export function slotManifestDigest(manifest: SlotManifest): string {
  const { format, game_id, pack, slots } = manifest;
  return createHash("sha256")
    .update(canonicalJson({ format, game_id, pack, slots: slots.map(withoutDefaults) }))
    .digest("hex");
}

export interface PackFileInput {
  /** The slot's name. */
  readonly slot: string;
  /** The file's name in the pack (`<slot>.<extension>`). */
  readonly path: string;
  readonly item_id: string;
  readonly sha256: string;
  readonly media_type: string;
  readonly size_bytes: number;
  /** The attributes the exporter declares in `pack_attributes` (those the item has). */
  readonly attributes: AttributeValues;
}

/** The content of `pack.json` (ADR-0042 §10). */
export interface PackManifest {
  readonly format: typeof PACK_FORMAT;
  readonly game_id: string | null;
  readonly pack: string | null;
  /** Whether this export's format is the album's delivery exporter (false: a projection). */
  readonly delivery: boolean;
  /** The format this export was made with. */
  readonly exporter: string;
  readonly album: {
    readonly id: string;
    readonly name: string;
    readonly revision: number;
    readonly published_at: string;
  };
  readonly manifest_digest: string | null;
  /** In slot name order. */
  readonly files: readonly PackFileInput[];
}

/** The `pack.json` object of a snapshot and the files an exporter wrote (one per slot). */
export function packManifest(snapshot: ExportSnapshot, files: readonly PackFileInput[]): PackManifest {
  const { album } = snapshot;
  return {
    format: PACK_FORMAT,
    game_id: album.manifest?.game_id ?? null,
    pack: album.manifest?.pack ?? null,
    delivery: album.format === album.exporter,
    exporter: album.format,
    album: { id: album.id, name: album.name, revision: album.revision, published_at: album.published_at },
    manifest_digest: album.manifest?.digest ?? null,
    files: [...files].sort((a, b) => (a.slot < b.slot ? -1 : a.slot > b.slot ? 1 : 0)),
  };
}

/** `pack.json` as an export file: canonical JSON, two-space indented, ending with a newline. */
export function packManifestFile(snapshot: ExportSnapshot, files: readonly PackFileInput[]): ExportFile {
  return {
    name: PACK_FILE_NAME,
    bytes: new TextEncoder().encode(`${canonicalJson(packManifest(snapshot, files), 2)}\n`),
    media_type: "application/json",
  };
}
