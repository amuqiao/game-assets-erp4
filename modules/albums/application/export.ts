// 正式导出只读有效修订的归档。通用册导出与正式册的发布任务共用下方原件读取、编码和打包。
import { AppError, sha256Hex, type Tx } from "@erp4/platform";
import {
  type AttributeValues,
  EXPORT_FILE_TYPES,
  type ExporterDeclaration,
  type ExportOutput,
  type ExportSnapshot,
  type ExportSnapshotItem,
  exportFileProblems,
  type GameDeclaration,
  zipEntryProblems,
} from "@erp4/sdk";
import type { ImageExport } from "../contract/schemas.ts";
import {
  canonicalJson,
  EXPORT_MAX_BYTES,
  exportBytes,
  fileBase,
  type ManifestItem,
  manifestOf,
  originalPath,
} from "../domain/export.ts";
import { exportRefusal } from "../domain/rules.ts";
import { orderCells } from "../domain/structure.ts";
import {
  ASSET_PACK,
  contractExportRefusal,
  exportImageAssetPack,
  type ImageEncoder,
  optionalSlotIds,
} from "./asset-pack.ts";
import { type AlbumsDeps, issuesError, notFound, refusalError, requireGame } from "./deps.ts";
import { mediaOf } from "./media.ts";
import { exporterOf } from "./operators.ts";
import type { AlbumRecord, SlotRecord } from "./ports.ts";
import { releasePolicy } from "./release-formats.ts";

export const EXPORT_JOB_TYPE = "albums.export";

export interface ExportParams {
  readonly album_id: string;
  /** Absent: the album's delivery exporter (resolved at admission and frozen in the basis). */
  readonly format?: string | undefined;
  readonly image_export?: ImageExport | undefined;
}

/** What admission freezes: the revision of the published album the request saw, and the format it resolved to. */
export interface ExportBasis {
  readonly album_revision: number;
  readonly format: string;
}

/** The type's own result (the engine adds `files[]` next to it). */
export interface ExportValue {
  readonly album_revision: number;
  readonly format: string;
}

/** One ZIP entry before packing. */
export interface PackEntry {
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly level: 0 | 6;
}

/**
 * What the execution writes through (the engine's `ctx.writeFile`), packs with (fflate on the thread pool,
 * infrastructure) and is aborted by (the leaf's `signal`: cancel or the deadline).
 */
export interface ExportIo {
  readonly writeFile: (
    name: string,
    mediaType: string,
    bytes: Uint8Array,
  ) => Promise<{ name: string; media_type: string; size_bytes: number }>;
  readonly encodeImage: ImageEncoder;
  readonly zip: (entries: readonly PackEntry[]) => Promise<Uint8Array>;
  readonly signal: AbortSignal;
}

type ExportDeps = Pick<AlbumsDeps, "store" | "items" | "registry">;

const ZIP_MEDIA_TYPE = "application/zip";

/** Media already compressed are stored as they are (level 0); everything else is deflated at level 6. */
const STORED = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "audio/mpeg",
  "application/zip",
  "application/pdf",
]);
const levelOf = (mediaType: string): 0 | 6 => (STORED.has(mediaType) ? 0 : 6);

/** The original's extension by media type (the export file convention's list), `bin` for any other type. */
const extensionOf = (mediaType: string) => EXPORT_FILE_TYPES[mediaType]?.[0] ?? "bin";

/** The precheck (after the idempotency replay): the album of the game (404), not deleted, published. */
export async function exportPrecheck(tx: Tx, deps: ExportDeps, gameId: string, albumId: string): Promise<void> {
  const album = await deps.store.lock(tx, gameId, albumId, "SHARE");
  if (album === undefined) throw notFound(albumId);
  const refusal =
    exportRefusal({ state: album.state, deleted: album.deleted_at !== null }) ??
    (album.archives.length ? null : contractExportRefusal(requireGame(deps, gameId), album));
  if (refusal !== null) throw refusalError(refusal);
}

/** The admission hook: the format exists (EXPORTER_NOT_FOUND) and the revision is frozen. */
export async function admitExport(tx: Tx, deps: ExportDeps, gameId: string, params: ExportParams) {
  const album = await deps.store.find(tx, gameId, params.album_id);
  if (album === undefined) throw notFound(params.album_id);
  const retired = album.archives.length ? null : contractExportRefusal(requireGame(deps, gameId), album);
  if (retired) throw refusalError(retired);
  const format = params.format ?? album.exporter;
  if (album.manifest?.contract_digest && (format !== ASSET_PACK || params.image_export))
    throw issuesError("VALIDATION_FAILED", [
      { path: ["format"], code: "NOT_ALLOWED", message: "合同册统一按登记规格整册导出" },
    ]);
  const archived = archiveFor(requireGame(deps, gameId), album, format);
  if (archived) {
    if (params.image_export)
      throw issuesError("VALIDATION_FAILED", [
        { path: ["image_export"], code: "NOT_ALLOWED", message: "正式发布包不可重新编码" },
      ]);
    return { album_revision: album.revision, format } satisfies ExportBasis;
  }
  exporterOf(requireGame(deps, gameId), format);
  if (params.image_export) {
    if (format !== ASSET_PACK) {
      throw issuesError("VALIDATION_FAILED", [
        { path: ["image_export"], code: "NOT_ALLOWED", message: "图片编码只用于素材包导出" },
      ]);
    }
    const slots = await deps.store.slots(tx, album.id);
    if (!slots.some((slot) => slot.id === params.image_export?.slot_id)) {
      throw issuesError("VALIDATION_FAILED", [
        { path: ["image_export", "slot_id"], code: "REF_NOT_FOUND", message: "册位不存在" },
      ]);
    }
  }
  return { album_revision: album.revision, format } satisfies ExportBasis;
}

interface ExportRead {
  readonly game: GameDeclaration;
  readonly exporter: ExporterDeclaration | null;
  readonly format: string;
  readonly album: AlbumRecord;
  readonly slots: readonly SlotRecord[];
  readonly cells: readonly { readonly id: string; readonly slot_id: string; readonly item_id: string }[];
  /** The cells' items and their direct sources, by id. */
  readonly items: ReadonlyMap<string, Awaited<ReturnType<ExportDeps["items"]["snapshotItems"]>>[number]>;
  readonly sources: ReadonlyMap<string, readonly { role: string; position: number | null; item_id: string }[]>;
  readonly sourceIds: readonly string[];
}

const missing = (ids: readonly string[]) =>
  new AppError("ITEM_CONTENT_MISSING", { detail: `件的原件不可用：${[...new Set(ids)].sort().join("、")}` });

/** Whether the snapshot carries the direct sources with their bytes: the generic exporter and the default say yes. */
const needsSources = (exporter: ExporterDeclaration | null) =>
  exporter === null || exporter.needs_source_bytes !== false;

/** 正式交付只能取对应修订已登记的实物。已冻结的旧册也不得改走通用导出。 */
export function archiveFor(game: GameDeclaration, album: AlbumRecord, format: string) {
  const archive = album.archives.find((a) => a.format === format);
  if (archive) return archive;
  if (
    album.archives.length ||
    releasePolicy(game, album) ||
    game.exporters?.some((e) => e.format === format && e.release)
  )
    throw new AppError("ALBUM_CHANGED", { detail: "该修订没有此格式的有效发布包，请复制到正式册并重新审核发布" });
  return undefined;
}

export async function authorizeExport(tx: Tx, deps: ExportDeps, gameId: string, albumId: string, basis: ExportBasis) {
  const album = await deps.store.lock(tx, gameId, albumId, "SHARE");
  if (!album || album.deleted_at || album.state !== "PUBLISHED" || album.revision !== basis.album_revision)
    throw new AppError("ALBUM_CHANGED", { detail: "原发布修订已失效，请从当前发布重新导出" });
  return archiveFor(requireGame(deps, gameId), album, basis.format);
}

export async function readExport(tx: Tx, deps: ExportDeps, gameId: string, albumId: string, basis: ExportBasis) {
  await deps.store.snapshot(tx);
  const album = await deps.store.find(tx, gameId, albumId);
  if (!album) throw new AppError("ALBUM_DELETED", { detail: `册 ${albumId} 已永久清除` });
  if (album.deleted_at || album.state !== "PUBLISHED" || album.revision !== basis.album_revision)
    throw new AppError("ALBUM_CHANGED", {
      detail: `受理时修订号 ${basis.album_revision}，现在修订号 ${album.revision}、${album.deleted_at === null ? album.state : "已删除"}`,
    });
  const archive = archiveFor(requireGame(deps, gameId), album, basis.format);
  if (archive) return { archive, album };
  return readContents(tx, deps, album, basis.format);
}

export async function readContents(tx: Tx, deps: ExportDeps, album: AlbumRecord, format: string) {
  const gameId = album.game_id;
  const game = requireGame(deps, gameId);
  const exporter = exporterOf(game, format);
  const slots = await deps.store.slots(tx, album.id);
  const ordered = orderCells(slots, await deps.store.cells(tx, album.id));
  const optional = optionalSlotIds(game, album, slots, ordered);
  const cells = ordered
    .filter((c) => c.item_id !== null || !optional.has(c.slot_id))
    .map((c) => {
      if (c.item_id === null) throw new Error(`Published album ${album.id} has an empty cell ${c.id}`);
      return { id: c.id, slot_id: c.slot_id, item_id: c.item_id, product_id: c.product_id };
    });
  const ids = cells.map((c) => c.item_id);
  const sourceParents = needsSources(exporter)
    ? ids
    : cells.filter((c) => game.products.find((p) => p.id === c.product_id)?.delivery_roles).map((c) => c.item_id);
  const relations = await deps.items.directSources(tx, gameId, sourceParents);
  const sourceIds = [...new Set(relations.map((r) => r.source_item_id))];
  const found = await deps.items.snapshotItems(tx, gameId, [...new Set([...ids, ...sourceIds])]);
  const items = new Map(found.map((i) => [i.id, i]));
  const absent = [...ids, ...sourceIds].filter((id) => !items.has(id));
  if (absent.length > 0) throw missing(absent);
  const total = exportBytes(found.map((i) => i.content));
  if (total > EXPORT_MAX_BYTES)
    throw new AppError("ALBUM_EXPORT_TOO_LARGE", {
      detail: `载入的原件共 ${total} 字节，上限 ${EXPORT_MAX_BYTES} 字节`,
    });
  const sources = new Map<string, { role: string; position: number | null; item_id: string }[]>();
  for (const r of relations)
    sources.set(r.item_id, [
      ...(sources.get(r.item_id) ?? []),
      { role: r.role, position: r.position, item_id: r.source_item_id },
    ]);
  return { game, exporter, format, album, slots, cells, items, sources, sourceIds } satisfies ExportRead;
}

/** Reads every distinct original once and checks it against its digest; every missing one is listed at once. */
async function readBytes(deps: Pick<ExportDeps, "items">, read: ExportRead): Promise<Map<string, Uint8Array>> {
  const bytes = new Map<string, Uint8Array>();
  const absent: string[] = [];
  const bySha = new Map<string, string[]>();
  for (const item of read.items.values())
    bySha.set(item.content.sha256, [...(bySha.get(item.content.sha256) ?? []), item.id]);
  for (const [sha, holders] of [...bySha].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const item = read.items.get(holders[0] as string);
    const loaded = item === undefined ? null : await deps.items.readBlob(item.content);
    if (loaded === null || sha256Hex(loaded) !== sha) absent.push(...holders);
    else bytes.set(sha, loaded);
  }
  if (absent.length > 0) throw missing(absent);
  return bytes;
}

function snapshotOf(
  read: ExportRead,
  bytes: ReadonlyMap<string, Uint8Array>,
  gameId: string,
  format: string,
): ExportSnapshot {
  const view = (id: string, withSources: boolean): ExportSnapshotItem => {
    const item = read.items.get(id);
    if (item === undefined) throw new Error(`Item ${id} is not in the export snapshot`);
    return {
      item_id: item.id,
      ...(item.bake_output ? { bake_output: item.bake_output } : {}),
      product: item.product_id,
      title: item.title,
      attributes: item.attributes as AttributeValues,
      grade: item.grade,
      recommended: item.recommended,
      content: bytes.get(item.content.sha256) as Uint8Array,
      media_type: item.content.media_type,
      sha256: item.content.sha256,
      media: mediaOf(item.content.sha256, item.content.media_type, bytes.get(item.content.sha256) as Uint8Array),
      sources: withSources ? (read.sources.get(id) ?? []) : [],
    };
  };
  return {
    album: {
      id: read.album.id,
      game_id: gameId,
      name: read.album.name,
      revision: read.album.revision,
      published_at: (read.album.published_at as Date).toISOString(),
      exporter: read.album.exporter,
      format,
      manifest: read.album.manifest === null ? null : { game_id: gameId, ...read.album.manifest },
    },
    slots: read.slots.map((slot) => ({
      slot_id: slot.id,
      name: slot.name,
      target: slot.target,
      part: slot.part,
      variant: slot.variant,
      spec: slot.spec,
      state: slot.state,
      title: slot.title,
      cells: read.cells
        .filter((c) => c.slot_id === slot.id)
        .map((c) => ({ cell_id: c.id, item: view(c.item_id, true) })),
    })),
    sources: Object.fromEntries(read.sourceIds.map((id) => [id, view(id, false)])),
  };
}

/** The generic exporter: the canonical manifest and each cell's original under `items/`. */
function genericEntries(snapshot: ExportSnapshot): PackEntry[] {
  const manifestItem = (item: ExportSnapshotItem): ManifestItem => ({
    item_id: item.item_id,
    product: item.product,
    title: item.title,
    grade: item.grade,
    recommended: item.recommended,
    attributes: item.attributes,
    sha256: item.sha256,
    media_type: item.media_type,
    size_bytes: item.content.byteLength,
  });
  const manifest = manifestOf(
    {
      album: snapshot.album,
      slots: snapshot.slots.map((s) => ({
        slot_id: s.slot_id,
        name: s.name,
        cells: s.cells.map((c) => ({ cell_id: c.cell_id, item: manifestItem(c.item) })),
      })),
    },
    extensionOf,
  );
  const originals = snapshot.slots.flatMap((s) =>
    s.cells.map((c) => ({
      path: originalPath(c.item.item_id, extensionOf(c.item.media_type)),
      bytes: c.item.content,
      level: levelOf(c.item.media_type),
    })),
  );
  return [{ path: "manifest.json", bytes: new TextEncoder().encode(canonicalJson(manifest)), level: 6 }, ...originals];
}

const outputInvalid = (format: string, problems: readonly string[]) =>
  new AppError("EXPORT_OUTPUT_INVALID", {
    detail: `${format}：${problems.slice(0, 5).join("；")}${problems.length > 5 ? `（另有 ${problems.length - 5} 处）` : ""}`,
  });

/**
 * The game exporter's output as ZIP entries: a refusal fails the Job with every problem (ALBUM_EXPORT_REJECTED,
 * `problems[]`); files must follow the file convention, each becoming an entry at the ZIP's root.
 */
function gameEntries(format: string, output: ExportOutput): PackEntry[] {
  if ("problems" in output) {
    if (output.problems.length === 0) throw outputInvalid(format, ["拒绝导出却没有列出问题"]);
    throw new AppError("ALBUM_EXPORT_REJECTED", {
      detail: `${output.problems.length} 处问题`,
      extensions: {
        problems: output.problems.map((p) => ({
          ...(p.slot_index === undefined ? {} : { slot_index: p.slot_index }),
          ...(p.cell_id === undefined ? {} : { cell_id: p.cell_id }),
          code: p.code,
          message: p.message,
        })),
      },
    });
  }
  if (output.files.length === 0) throw outputInvalid(format, ["没有输出文件"]);
  const problems = exportFileProblems(output.files).map((p) => `文件 ${p.index}「${p.name}」${p.message}`);
  if (problems.length > 0) throw outputInvalid(format, problems);
  return output.files.map((f) => ({ path: f.name, bytes: f.bytes, level: levelOf(f.media_type) }));
}

/** Every ZIP entry path that breaks the segment rule of the file convention (`zipEntryProblems`), one line each. */
export function entryPathProblems(entries: readonly Pick<PackEntry, "path">[]): string[] {
  return entries.flatMap((e) => zipEntryProblems(e.path).map((p) => `条目「${e.path}」${p}`));
}

/** The execution (one leaf step; running it again rewrites the same bytes under the same name). */
export async function runExport(
  deps: Pick<ExportDeps, "items">,
  io: ExportIo,
  read: ExportRead,
  imageExport: ImageExport | undefined,
) {
  const { game, exporter, format } = read;
  const snapshot = snapshotOf(read, await readBytes(deps, read), game.id, format);
  const output =
    format === ASSET_PACK
      ? await exportImageAssetPack(snapshot, game, imageExport, io.encodeImage, io.signal)
      : exporter?.export(snapshot);
  const entries = output === undefined ? genericEntries(snapshot) : gameEntries(format, output);
  const paths = entryPathProblems(entries);
  if (paths.length > 0) throw outputInvalid(format, paths);
  // The same limit holds for what the exporter writes (a decoded or derived file may be larger than its source).
  const written = entries.reduce((sum, e) => sum + e.bytes.byteLength, 0);
  if (written > EXPORT_MAX_BYTES)
    throw new AppError("ALBUM_EXPORT_TOO_LARGE", {
      detail: `导出文件共 ${written} 字节，上限 ${EXPORT_MAX_BYTES} 字节`,
    });
  const base = fileBase(read.album.name);
  const imageSuffix = imageExport ? `.${imageExport.format.toLowerCase()}` : "";
  const name = exporter === null ? `${base}.zip` : `${base}.${format}${imageSuffix}.zip`;
  const zip = await io.zip(entries);
  // Aborted after the packing finished: the ZIP is dropped, not written.
  io.signal.throwIfAborted();
  const file = await io.writeFile(name, ZIP_MEDIA_TYPE, zip);
  return { value: { album_revision: read.album.revision, format } satisfies ExportValue, files: [file] };
}
