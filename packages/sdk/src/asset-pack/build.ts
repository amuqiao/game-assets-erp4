// 素材包的写入端（ADR-0044 §7）：平台的导出器把册里的格交给各产品的 `delivery` 映射，补上条目的身份与文件字段，按 schema 与
// 跨条目规则校验，问题一次列全并定位到格；通过的写成索引。发布前的预检与导出用同一个函数，所以发布放行的册导出不会被拒。
// 只做类型层面的 import，不用 `node:*`。
import { canonicalJson } from "../canonical-json.ts";
import { EXPORT_FILE_TYPES } from "../files.ts";
import type { DeliveryItem, DeliveryMapping, DeliverySlot } from "../products.ts";
import {
  ASSET_PACK_FORMAT,
  ASSET_PACK_VERSION,
  type AssetPackDocument,
  AudioEntry,
  ImageEntry,
  JsonEntry,
  type ResolvedEntry,
  resolveEntry,
} from "./schema.ts";
import { type AssetPackProblem, validateEntries } from "./validate.ts";

/** 条目对应的一格：它在册里的位置、册位与件（只要映射与文件字段用到的）。 */
export interface PackCell {
  readonly slot_index: number;
  readonly cell_id: string;
  readonly slot: DeliverySlot;
  readonly item: DeliveryItem & { readonly sha256: string; readonly size_bytes: number };
}

/** 一个问题，定位到册位与格（整册的问题没有位置）。 */
export interface PackProblem {
  readonly slot_index?: number;
  readonly cell_id?: string;
  readonly code: string;
  readonly message: string;
}

export interface PackHeaderInput {
  readonly contract: string;
  readonly game_id: string;
  readonly pack: string | null;
  readonly album: AssetPackDocument["album"];
  readonly manifest_digest: string | null;
  /** 来自册上的交付导出器（false：同一修订号的另一种格式，即投影）。 */
  readonly delivery: boolean;
}

const issueText = (issue: { path: PropertyKey[]; message: string }) =>
  `${issue.path.length === 0 ? "" : `${issue.path.map(String).join(".")}：`}${issue.message}`;

/** 文件扩展名：由媒体类型定（导出文件约定的第一个扩展名）。 */
export const extensionOfMedia = (mediaType: string): string => EXPORT_FILE_TYPES[mediaType]?.[0] ?? "bin";

/** 条目的文件路径：`<key>.<扩展名>`，平铺在包根。 */
export const entryPath = (key: string, mediaType: string): string => `${key}.${extensionOfMedia(mediaType)}`;

/**
 * 逐格映射并校验。`mappingOf` 给出产品的映射（没有就是这个产品交付不了）。返回按键排序的条目，或全部问题（按册位与格的
 * 顺序；跨条目的问题定位到涉及的格）。
 */
export function buildEntries(
  cells: readonly PackCell[],
  mappingOf: (productId: string) => DeliveryMapping | undefined,
): { readonly entries: readonly ResolvedEntry[] } | { readonly problems: readonly PackProblem[] } {
  const problems: PackProblem[] = [];
  const entries: ResolvedEntry[] = [];
  const cellOfKey = new Map<string, PackCell>();
  for (const cell of cells) {
    const at = (code: string, message: string) =>
      problems.push({
        slot_index: cell.slot_index,
        cell_id: cell.cell_id,
        code,
        message: `册位「${cell.slot.name}」：${message}`,
      });
    const mapping = mappingOf(cell.item.product);
    if (mapping === undefined) {
      at("NO_DELIVERY", `产品 ${cell.item.product} 没有声明交付映射`);
      continue;
    }
    const mapped = mapping(cell.item, cell.slot);
    if ("problems" in mapped) {
      for (const p of mapped.problems) at(p.code, p.message);
      continue;
    }
    const raw = {
      key: cell.slot.name,
      slot_id: cell.slot.slot_id,
      target: cell.slot.target,
      part: cell.slot.part,
      variant: cell.slot.variant,
      group: mapped.group ?? null,
      kind: mapped.kind,
      path: entryPath(cell.slot.name, cell.item.media_type),
      media_type: cell.item.media_type,
      size_bytes: cell.item.size_bytes,
      sha256: cell.item.sha256,
      item_id: cell.item.item_id,
      ...mapped.blocks,
      extensions: mapped.extensions ?? {},
    };
    const parsed = (mapped.kind === "audio" ? AudioEntry : mapped.kind === "json" ? JsonEntry : ImageEntry).safeParse(
      raw,
    );
    if (!parsed.success) {
      for (const issue of parsed.error.issues) at("ENTRY_INVALID", issueText(issue));
      continue;
    }
    const entry = resolveEntry(parsed.data);
    entries.push(entry);
    cellOfKey.set(entry.key, cell);
  }
  const across: AssetPackProblem[] = validateEntries(entries);
  for (const problem of across) {
    const cell = problem.key === undefined ? undefined : cellOfKey.get(problem.key);
    problems.push({
      ...(cell === undefined ? {} : { slot_index: cell.slot_index, cell_id: cell.cell_id }),
      code: problem.code,
      message: cell === undefined ? problem.message : `册位「${cell.slot.name}」：${problem.message}`,
    });
  }
  if (problems.length > 0) return { problems };
  return { entries: entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)) };
}

/** 包的索引对象：包头加条目，扩展命名空间按条目汇总（`extensions_used` 排序，没有必需的扩展）。 */
export function assetPackDocument(header: PackHeaderInput, entries: readonly ResolvedEntry[]): AssetPackDocument {
  const used = [...new Set(entries.flatMap((e) => Object.keys(e.extensions)))].sort();
  return {
    format: ASSET_PACK_FORMAT,
    version: ASSET_PACK_VERSION,
    generator: { name: "erp4", contract: header.contract },
    game_id: header.game_id,
    pack: header.pack,
    album: header.album,
    manifest_digest: header.manifest_digest,
    delivery: header.delivery,
    projection: !header.delivery,
    extensions_used: used,
    extensions_required: [],
    entries: [...entries],
  };
}

/** `asset-pack.json` 的字节：规范 JSON、键排序、两空格缩进、末尾换行（ADR-0044 §2）。 */
export function assetPackIndexBytes(document: AssetPackDocument): Uint8Array {
  return new TextEncoder().encode(`${canonicalJson(document, 2)}\n`);
}
