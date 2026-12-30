// The platform's delivery exporter `asset-pack` (ADR-0044 §7): the cells' items go through their products' `delivery`
// mappings into the entries of an `erp4.asset-pack` (SDK `@erp4/sdk/asset-pack`, one implementation for the exporter and
// for the pre-run that publishing does), and the pack is the index plus the files. Problems are listed at once and
// located to the cell. The ZIP itself is the platform's deterministic one.
import { sha256Hex, type Tx } from "@erp4/platform";
import type {
  DeliveryMapping,
  ExporterDeclaration,
  ExportFile,
  ExportOutput,
  ExportSnapshot,
  ExportSnapshotItem,
  GameDeclaration,
} from "@erp4/sdk";
import { type AssetContract, canonicalJson, contractPositions, contractProblems } from "@erp4/sdk";
import {
  ASSET_PACK_FILE_NAME,
  type AssetPackSelection,
  assetPackDocument,
  assetPackIndexBytes,
  buildEntries,
  entryPath,
  type PackCell,
  type PackProblem,
  type ResolvedEntry,
} from "@erp4/sdk/asset-pack";
import type { ImageExport } from "../contract/schemas.ts";
import type { Issue } from "../domain/issues.ts";
import { deliveryNameIssues } from "../domain/manifest.ts";
import { type DeliverySource, expandDeliverySelections, extraSlotIssue } from "./delivery-selections.ts";
import type { AlbumsDeps } from "./deps.ts";
import { knownMedia, mediaOf, readsMedia } from "./media.ts";
import type { AlbumRecord, CellRecord, SlotRecord } from "./ports.ts";

/** The exporter's format: the platform's, available to every game. */
export const ASSET_PACK = "asset-pack";

export const ASSET_PACK_EXPORTER = {
  format: ASSET_PACK,
  title: "素材包",
  description:
    "引擎无关的素材交付包（erp4.asset-pack）：索引 asset-pack.json 加图片、音频与参数 JSON，条目由各产品声明的交付映射生成",
} as const;

/** The contract milestone written into pack headers for tracing only (a test keeps it equal to the delivered one). */
export const ASSET_PACK_CONTRACT = "M17";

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

function checkContract(game: GameDeclaration, digest: string | undefined, cells: PackCell[]) {
  if (!digest) return { problems: [] };
  const contract = game.asset_contracts?.find((c) => c.digest === digest);
  if (!contract) return { problems: [{ code: "CONTRACT_UNKNOWN", message: "当前游戏未登记此版本的合同" }] };
  return { contract, problems: contractProblems(contract, cells) };
}

/** 已停用的接收合同仅可查看历史，不能新发交付。 */
export function contractExportRefusal(game: GameDeclaration, album: Pick<AlbumRecord, "manifest">) {
  const digest = album.manifest?.contract_digest;
  return digest && !game.asset_contracts?.some((c) => c.digest === digest)
    ? { code: "ALBUM_DELIVERY_UNMET", reason: "该册的交付合同已停用，请按当前合同重新组册" }
    : null;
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

function packItem(item: ExportSnapshotItem): PackCell["item"] {
  return {
    item_id: item.item_id,
    ...(item.bake_output ? { bake_output: item.bake_output } : {}),
    product: item.product,
    title: item.title,
    attributes: item.attributes,
    grade: item.grade,
    media_type: item.media_type,
    media: item.media,
    sha256: item.sha256,
    size_bytes: item.content.byteLength,
  };
}

/** The pack of a snapshot: the index and the files, or every problem. */
function prepareAssetPack(snapshot: ExportSnapshot, game: GameDeclaration) {
  const selected = snapshot.slots.flatMap((slot, slot_index) =>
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
          ...(c.item.bake_output ? { bake_output: c.item.bake_output } : {}),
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
  const digest = snapshot.album.manifest?.contract_digest;
  const contract = game.asset_contracts?.find((c) => c.digest === digest);
  if (digest && !contract) return { problems: [{ code: "CONTRACT_UNKNOWN", message: "当前游戏未登记此版本的合同" }] };
  const sourceItems = Object.values(snapshot.sources);
  const allItems = new Map([
    ...selected.map((c) => [c.item.item_id, c.item] as const),
    ...sourceItems.map((item) => [item.item_id, packItem(item)] as const),
  ]);
  const sources = new Map(snapshot.slots.flatMap((s) => s.cells.map((c) => [c.item.item_id, c.item.sources] as const)));
  const expanded = contract
    ? expandDeliverySelections(contract, selected, game.products, sources, allItems)
    : undefined;
  if (expanded?.problems.length) return { problems: expanded.problems };
  const cells = expanded?.cells ?? selected;
  const checked = checkContract(game, digest, cells);
  if (checked.problems.length) return { problems: checked.problems };
  const built = buildEntries(cells, mappingOf(game));
  if ("problems" in built) return { problems: built.problems };
  const contents = new Map([
    ...snapshot.slots.flatMap((s) => s.cells.map((c) => [c.item.item_id, c.item.content] as const)),
    ...sourceItems.map((i) => [i.item_id, i.content] as const),
  ]);
  const problems = cells.flatMap(
    (cell) => deliveryCheck(game, cell)?.(contents.get(cell.item.item_id) as Uint8Array) ?? [],
  );
  if (problems.length) return { problems };
  const products = new Map(cells.map((c) => [c.slot.name, c.item.product]));
  const entries = contract ? built.entries.map((e) => ({ ...e, product_id: products.get(e.key) })) : built.entries;
  return { entries, contents, cells, contract, selections: expanded?.selections };
}

function assetPackOutput(
  { album }: ExportSnapshot,
  entries: readonly ResolvedEntry[],
  contents: ReadonlyMap<string, Uint8Array>,
  encoded: ReadonlyMap<string, Uint8Array>,
  projection: boolean,
  contract: AssetContract | undefined,
  selections?: AssetPackSelection[],
): ExportOutput {
  const document = assetPackDocument(
    {
      contract: ASSET_PACK_CONTRACT,
      game_id: album.game_id,
      pack: album.manifest?.pack ?? null,
      album: { id: album.id, name: album.name, revision: album.revision, published_at: album.published_at },
      manifest_digest: album.manifest?.digest ?? null,
      delivery: !projection && album.exporter === album.format,
    },
    entries,
  );
  if (selections) document.selections = selections;
  if (contract)
    document.asset_contract = {
      id: contract.definition.id,
      version: contract.definition.version,
      digest: contract.digest,
    };
  const files: ExportFile[] = [
    { name: ASSET_PACK_FILE_NAME, bytes: assetPackIndexBytes(document), media_type: "application/json" },
    ...entries.map((e) => ({
      name: e.path,
      bytes: encoded.get(e.key) ?? (contents.get(e.item_id) as Uint8Array),
      media_type: e.media_type,
    })),
  ];
  return { files };
}

export function exportAssetPack(snapshot: ExportSnapshot, game: GameDeclaration): ExportOutput {
  const pack = prepareAssetPack(snapshot, game);
  if ("problems" in pack) return { problems: pack.problems };
  if (pack.contract?.definition.jpeg)
    return { problems: [{ code: "ENCODER_REQUIRED", message: "合同要求正式交付编码" }] };
  return assetPackOutput(snapshot, pack.entries, pack.contents, new Map(), false, pack.contract, pack.selections);
}

export type ImageEncoder = (
  bytes: Uint8Array,
  size: { readonly width: number; readonly height: number },
  options: Pick<ImageExport, "format" | "quality">,
) => Promise<Uint8Array>;

/** 从同一修订投影出运行图片。原件先通过产品校验，成品使用独立的路径与摘要。 */
export async function exportImageAssetPack(
  snapshot: ExportSnapshot,
  game: GameDeclaration,
  options: ImageExport | undefined,
  encode: ImageEncoder,
  signal: AbortSignal,
): Promise<ExportOutput> {
  const pack = prepareAssetPack(snapshot, game);
  if ("problems" in pack) return { problems: pack.problems };
  const jpeg = pack.contract?.definition.jpeg;
  const encoding = options ?? (jpeg && { format: "JPEG" as const, quality: jpeg.quality });
  if (!encoding)
    return assetPackOutput(snapshot, pack.entries, pack.contents, new Map(), false, pack.contract, pack.selections);
  // 手选投影作用于册位，正式合同编码只作用于指定角色的交付键。
  const selected = pack.entries.filter((entry) =>
    options ? entry.slot_id === options.slot_id : entry.key === jpeg?.key,
  );
  const selectedKeys = new Set(selected.map((entry) => entry.key));
  const problems = selected.flatMap((entry): PackProblem[] => {
    const allowed =
      entry.kind === "image" &&
      entry.media_type === "image/png" &&
      entry.grid.frames === 1 &&
      !entry.layers &&
      !entry.nine_slice &&
      (encoding.format !== "JPEG" || entry.image.alpha === "none");
    if (allowed) return [];
    const cell = pack.cells.find((c) => c.slot.slot_id === entry.slot_id && c.item.item_id === entry.item_id);
    return [
      {
        ...(cell === undefined ? {} : { slot_index: cell.slot_index, cell_id: cell.cell_id }),
        code: "DELIVERY_CONTENT_INVALID",
        message: `「${entry.key}」须为单帧、无分层和九宫格的 PNG。转 JPEG 时须为不透明图。`,
      },
    ];
  });
  if (selected.length === 0)
    return { problems: [{ code: "DELIVERY_CONTENT_INVALID", message: "选中的册位没有交付文件" }] };
  if (problems.length) return { problems };

  const media_type = encoding.format === "JPEG" ? "image/jpeg" : "image/webp";
  const encoded = new Map<string, Uint8Array>();
  const entries: ResolvedEntry[] = [];
  for (const entry of pack.entries) {
    if (!selectedKeys.has(entry.key) || entry.kind !== "image") {
      entries.push(entry);
      continue;
    }
    signal.throwIfAborted();
    const original = pack.contents.get(entry.item_id);
    if (original === undefined) throw new Error(`找不到图片原件 ${entry.item_id}`);
    let bytes: Uint8Array;
    try {
      bytes = await encode(original, entry.image, encoding);
    } catch (error) {
      signal.throwIfAborted();
      return {
        problems: [
          {
            code: "DELIVERY_CONTENT_INVALID",
            message: `「${entry.key}」图片编码失败：${error instanceof Error ? error.message : String(error)}`,
          },
        ],
      };
    }
    encoded.set(entry.key, bytes);
    entries.push({
      ...entry,
      path: entryPath(entry.key, media_type),
      media_type,
      size_bytes: bytes.byteLength,
      sha256: sha256Hex(bytes),
      extensions: {
        ...entry.extensions,
        erp4: {
          ...entry.extensions.erp4,
          image_export: {
            format: encoding.format.toLowerCase(),
            quality: encoding.quality,
            source_sha256: entry.sha256,
          },
        },
      },
    });
  }
  signal.throwIfAborted();
  return assetPackOutput(
    snapshot,
    entries,
    pack.contents,
    encoded,
    options !== undefined,
    pack.contract,
    pack.selections,
  );
}

// ---- early rejection (ADR-0044 §7) ------------------------------------------------------------------------------

/** A product an `asset-pack` album asks for, with where the request names it. */
export interface RequestedProduct {
  readonly name: string;
  readonly product_id: string;
  readonly path: (string | number)[];
}

/** The issues of products without a delivery mapping. */
export function deliveryProductIssues(
  game: GameDeclaration,
  products: readonly RequestedProduct[],
  contract?: AssetContract,
): Issue[] {
  const issues: Issue[] = [];
  const required = new Map(contract?.definition.selections.map((s) => [s.position, s.product_id]));
  for (const p of products) {
    const expected = required.get(p.name);
    if (expected) {
      if (expected !== p.product_id)
        issues.push({ path: p.path, code: "NOT_ALLOWED", message: `必需位置「${p.name}」必须使用产品 ${expected}` });
      continue;
    }
    const reason = contract
      ? extraSlotIssue(contract, game.products, p.name, p.product_id)
      : !mappingOf(game)(p.product_id)
        ? `产品 ${p.product_id} 没有声明直接交付映射，不能放进素材包`
        : null;
    if (reason) issues.push({ path: p.path, code: "NOT_ALLOWED", message: reason });
  }
  return issues;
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
export function optionalSlotIds(
  game: GameDeclaration,
  album: Pick<AlbumRecord, "exporter" | "manifest">,
  slots: readonly SlotRecord[],
  cells: readonly CellRecord[],
) {
  const contract = game.asset_contracts?.find((c) => c.digest === album.manifest?.contract_digest);
  const ids = new Set<string>();
  if (album.exporter !== ASSET_PACK || !contract) return ids;
  for (const { slot, optional } of contractPositions(contract, game.products)) {
    if (!optional) continue;
    const matching = slots.filter((s) => s.name === slot.name);
    const actual = matching[0];
    if (
      !actual ||
      matching.length !== 1 ||
      actual.state === "STALE" ||
      actual.target !== (slot.target ?? slot.name) ||
      actual.part !== (slot.part ?? null) ||
      actual.variant !== (slot.variant ?? 1) ||
      canonicalJson(actual.spec) !== canonicalJson(slot.spec)
    )
      continue;
    const own = cells.filter((c) => c.slot_id === actual.id);
    if (own.length === 1 && own[0]?.product_id === slot.product_id) ids.add(actual.id);
  }
  return ids;
}

export async function deliveryProblems(
  tx: Tx,
  deps: Pick<AlbumsDeps, "items">,
  game: GameDeclaration,
  album: Pick<AlbumRecord, "game_id" | "exporter" | "manifest">,
  slots: readonly SlotRecord[],
  cells: readonly CellRecord[],
): Promise<PackProblem[]> {
  if (album.exporter !== ASSET_PACK) {
    const allowed = game.exporters?.find((e) => e.format === album.exporter)?.products;
    return allowed
      ? cells
          .filter((c) => !allowed.includes(c.product_id))
          .map((c) => ({ cell_id: c.id, code: "PRODUCT_NOT_ALLOWED", message: "该册无法交付产品 " + c.product_id }))
      : [];
  }
  const placed = cells.flatMap((c) => (c.item_id === null ? [] : [{ ...c, item_id: c.item_id }]));
  const found = new Map(
    (await deps.items.snapshotItems(tx, album.game_id, [...new Set(placed.map((c) => c.item_id))])).map((i) => [
      i.id,
      i,
    ]),
  );
  const compositeIds = placed
    .filter((c) => game.products.find((p) => p.id === c.product_id)?.delivery_roles)
    .map((c) => c.item_id);
  const relations = await deps.items.directSources(tx, album.game_id, compositeIds);
  const sourceIds = [...new Set(relations.map((r) => r.source_item_id))];
  const sourceItems = await deps.items.snapshotItems(tx, album.game_id, sourceIds);
  const sources = new Map<string, DeliverySource[]>();
  for (const relation of relations)
    sources.set(relation.item_id, [
      ...(sources.get(relation.item_id) ?? []),
      {
        role: relation.role,
        position: relation.position,
        item_id: relation.source_item_id,
      },
    ]);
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
        ...(item.bake_output ? { bake_output: item.bake_output } : {}),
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
  const digest = album.manifest?.contract_digest;
  const contract = game.asset_contracts?.find((c) => c.digest === digest);
  const allItems = new Map(packCells.map((c) => [c.item.item_id, c.item]));
  for (const item of sourceItems) {
    if (item.deleted_at) continue;
    allItems.set(item.id, {
      item_id: item.id,
      ...(item.bake_output ? { bake_output: item.bake_output } : {}),
      product: item.product_id,
      title: item.title,
      attributes: item.attributes as never,
      grade: item.grade,
      media_type: item.content.media_type,
      media: { sample_frames: null },
      sha256: item.content.sha256,
      size_bytes: item.content.size_bytes,
    });
  }
  const expanded = contract
    ? expandDeliverySelections(contract, packCells, game.products, sources, allItems)
    : undefined;
  if (expanded?.problems.length) return [...problems, ...expanded.problems];
  const leafCells = expanded?.cells ?? packCells;
  for (const cell of expanded?.cells ?? []) {
    const source = sourceItems.find((i) => i.id === cell.item.item_id);
    const check = deliveryCheck(game, cell);
    if (source && check) problems.push(...check(await deps.items.readBlob(source.content)));
  }
  if (contract) {
    const optional = optionalSlotIds(game, album, slots, cells);
    for (const position of contract.definition.selections) {
      if (position.optional && !slots.some((s) => s.name === position.position && optional.has(s.id)))
        problems.push({ code: "CONTRACT_SLOT_INVALID", message: `可选位置「${position.position}」缺失或规格不符` });
    }
  }
  if (contract || placed.length === cells.length) problems.push(...checkContract(game, digest, leafCells).problems);
  const built = buildEntries(leafCells, mappingOf(game));
  return "problems" in built ? [...built.problems, ...problems] : problems;
}
