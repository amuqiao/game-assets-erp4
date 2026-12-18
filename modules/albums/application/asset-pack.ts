// The platform's delivery exporter `asset-pack` (ADR-0044 §7): the cells' items go through their products' `delivery`
// mappings into the entries of an `erp4.asset-pack` (SDK `@erp4/sdk/asset-pack`, one implementation for the exporter and
// for the pre-run that publishing does), and the pack is the index plus the files. Problems are listed at once and
// located to the cell. The ZIP itself is the platform's deterministic one.
import type { Tx } from "@erp4/platform";
import type {
  DeliveryMapping,
  ExporterDeclaration,
  ExportFile,
  ExportOutput,
  ExportSnapshot,
  GameDeclaration,
} from "@erp4/sdk";
import {
  ASSET_PACK_FILE_NAME,
  assetPackDocument,
  assetPackIndexBytes,
  buildEntries,
  type PackCell,
  type PackProblem,
} from "@erp4/sdk/asset-pack";
import type { Issue } from "../domain/issues.ts";
import { deliveryNameIssues } from "../domain/manifest.ts";
import type { AlbumsDeps } from "./deps.ts";
import { knownMedia, mediaOf, readsMedia } from "./media.ts";
import type { AlbumRecord, CellRecord, SlotRecord } from "./ports.ts";

/** The exporter's format: the platform's, available to every game. */
export const ASSET_PACK = "asset-pack";

export const ASSET_PACK_EXPORTER = {
  format: ASSET_PACK,
  title: "素材包",
  description:
    "引擎无关的素材交付包（erp4.asset-pack）：索引 asset-pack.json 加图片与音频文件，条目由各产品声明的交付映射生成",
} as const;

/** The contract milestone written into pack headers for tracing only (a test keeps it equal to the delivered one). */
export const ASSET_PACK_CONTRACT = "M14";

/** The game's mapping of a product, if it declares one. */
export const mappingOf =
  (game: GameDeclaration) =>
  (productId: string): DeliveryMapping | undefined =>
    game.products.find((p) => p.id === productId)?.delivery;

/** `asset-pack` as an exporter declaration over the game's products (the snapshot carries no source bytes). */
export function assetPackExporter(game: GameDeclaration): ExporterDeclaration {
  return {
    ...ASSET_PACK_EXPORTER,
    needs_source_bytes: false,
    export: (snapshot) => exportAssetPack(snapshot, game),
  };
}

// 发布和导出使用相同的产品校验器。这里仅负责读原件与定位问题。
function deliveryCheck(game: GameDeclaration, cell: PackCell) {
  const check = game.products.find((p) => p.id === cell.item.product)?.delivery_check?.(cell.slot);
  if (!check) return undefined;
  return (bytes: Uint8Array | null): PackProblem[] => {
    const errors = bytes === null ? ["找不到交付原件"] : check(bytes, cell.item.attributes);
    return errors.map((message) => ({
      slot_index: cell.slot_index,
      cell_id: cell.cell_id,
      code: "DELIVERY_CONTENT_INVALID",
      message: `册位「${cell.slot.name}」：${message}`,
    }));
  };
}

/** The pack of a snapshot: the index and the files, or every problem. */
export function exportAssetPack(snapshot: ExportSnapshot, game: GameDeclaration): ExportOutput {
  const cells = snapshot.slots.flatMap((slot, slot_index) =>
    slot.cells.map(
      (c): PackCell => ({
        slot_index,
        cell_id: c.cell_id,
        slot: {
          slot_id: slot.slot_id,
          name: slot.name,
          target: slot.target,
          part: slot.part,
          variant: slot.variant,
          spec: slot.spec,
        },
        item: {
          item_id: c.item.item_id,
          product: c.item.product,
          title: c.item.title,
          attributes: c.item.attributes,
          grade: c.item.grade,
          media_type: c.item.media_type,
          media: c.item.media,
          sha256: c.item.sha256,
          size_bytes: c.item.content.byteLength,
        },
      }),
    ),
  );
  const built = buildEntries(cells, mappingOf(game));
  if ("problems" in built) return { problems: built.problems };
  const { album } = snapshot;
  const document = assetPackDocument(
    {
      contract: ASSET_PACK_CONTRACT,
      game_id: album.game_id,
      pack: album.manifest?.pack ?? null,
      album: { id: album.id, name: album.name, revision: album.revision, published_at: album.published_at },
      manifest_digest: album.manifest?.digest ?? null,
      delivery: album.exporter === album.format,
    },
    built.entries,
  );
  const contents = new Map(
    snapshot.slots.flatMap((s) => s.cells.map((c) => [c.item.item_id, c.item.content] as const)),
  );
  const problems = cells.flatMap(
    (cell) => deliveryCheck(game, cell)?.(contents.get(cell.item.item_id) as Uint8Array) ?? [],
  );
  if (problems.length) return { problems };
  const files: ExportFile[] = [
    { name: ASSET_PACK_FILE_NAME, bytes: assetPackIndexBytes(document), media_type: "application/json" },
    ...built.entries.map((e) => ({
      name: e.path,
      bytes: contents.get(e.item_id) as Uint8Array,
      media_type: e.media_type,
    })),
  ];
  return { files };
}

// ---- early rejection (ADR-0044 §7) ------------------------------------------------------------------------------

/** A product an `asset-pack` album asks for, with where the request names it. */
export interface RequestedProduct {
  readonly product_id: string;
  readonly path: (string | number)[];
}

/** The issues of products without a delivery mapping. */
export function deliveryProductIssues(game: GameDeclaration, products: readonly RequestedProduct[]): Issue[] {
  const declared = mappingOf(game);
  return products.flatMap((p) =>
    declared(p.product_id) === undefined
      ? [{ path: p.path, code: "NOT_ALLOWED", message: `产品 ${p.product_id} 没有声明交付映射，不能放进素材包` }]
      : [],
  );
}

/** Issues of the slot names of an `asset-pack` album (only the `checked` slots are reported, uniqueness over all). */
export function deliverySlotNameIssues(
  names: readonly { readonly name: string; readonly checked: boolean }[],
  path: (index: number) => (string | number)[],
): Issue[] {
  const checked = new Set(names.flatMap((n, i) => (n.checked ? [path(i).join("/")] : [])));
  return deliveryNameIssues(
    names.map((n) => n.name),
    path,
  ).filter((issue) => checked.has(issue.path.join("/")));
}

// ---- the pre-run of publishing ----------------------------------------------------------------------------------

/**
 * Runs the mappings over the album's filled cells exactly as the export will (A8 and A11, ADR-0044 §7): the problems,
 * located to slot and cell. Only an `asset-pack` album has any. Items are read in one call; a WAV's header gives its
 * sample frames (remembered by digest, so the album view does not read the same files again and again).
 */
export async function deliveryProblems(
  tx: Tx,
  deps: Pick<AlbumsDeps, "items">,
  game: GameDeclaration,
  album: Pick<AlbumRecord, "game_id" | "exporter">,
  slots: readonly SlotRecord[],
  cells: readonly CellRecord[],
): Promise<PackProblem[]> {
  if (album.exporter !== ASSET_PACK) return [];
  const placed = cells.flatMap((c) => (c.item_id === null ? [] : [{ ...c, item_id: c.item_id }]));
  const found = new Map(
    (await deps.items.snapshotItems(tx, album.game_id, [...new Set(placed.map((c) => c.item_id))])).map((i) => [
      i.id,
      i,
    ]),
  );
  const index = new Map(slots.map((s, i) => [s.id, i]));
  const packCells: PackCell[] = [];
  const problems: PackProblem[] = [];
  for (const cell of placed) {
    const item = found.get(cell.item_id);
    const slotIndex = index.get(cell.slot_id);
    if (item === undefined || slotIndex === undefined) continue;
    const slot = slots[slotIndex] as SlotRecord;
    let media = knownMedia(item.content.sha256, item.content.media_type);
    if (media === undefined && readsMedia(item.content.media_type)) {
      const bytes = await deps.items.readBlob(item.content);
      media = bytes === null ? { sample_frames: null } : mediaOf(item.content.sha256, item.content.media_type, bytes);
    }
    const placedCell: PackCell = {
      slot_index: slotIndex,
      cell_id: cell.id,
      slot: {
        slot_id: slot.id,
        name: slot.name,
        target: slot.target,
        part: slot.part,
        variant: slot.variant,
        spec: slot.spec,
      },
      item: {
        item_id: item.id,
        product: item.product_id,
        title: item.title,
        attributes: item.attributes as never,
        grade: item.grade,
        media_type: item.content.media_type,
        media: media ?? { sample_frames: null },
        sha256: item.content.sha256,
        size_bytes: item.content.size_bytes,
      },
    };
    packCells.push(placedCell);
    const check = deliveryCheck(game, placedCell);
    if (check) problems.push(...check(await deps.items.readBlob(item.content)));
  }
  const built = buildEntries(packCells, mappingOf(game));
  return "problems" in built ? [...built.problems, ...problems] : problems;
}
