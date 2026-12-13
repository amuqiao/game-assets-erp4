// 交付包导出器（ADR-0042 §10、§11，B2-0013）：一个包 = 每槽一个文件 + `pack.json`。游戏的同步脚本只收 `delivery` 为真、
// 摘要等于已提交摘要的包。两个导出器都不读来源件（`needs_source_bytes: false`），文件就是格里的件原样（皮肤图是 PNG，
// 音频是规范 WAV，`<槽名>.png` / `<槽名>.wav`）；有问题的格一次列全并定位到格。
import {
  type ExportFile,
  type ExportOutput,
  type ExportProblem,
  type ExportSnapshot,
  type ExportSnapshotItem,
  type PackFileInput,
  packManifestFile,
} from "@erp4/sdk";

/** 皮肤包交给游戏写回登记的属性（件有的才带）：锚点、帧宽、帧数、尺寸、层、状态、九宫格边距。 */
export const SKIN_PACK_ATTRIBUTES = [
  "anchor_names",
  "anchors",
  "alpha",
  "assembly",
  "channel",
  "frame_width",
  "frames",
  "height",
  "layers",
  "slice_bottom",
  "slice_left",
  "slice_right",
  "slice_top",
  "states",
  "width",
] as const;

/** 音频包交给游戏的属性。 */
export const AUDIO_PACK_ATTRIBUTES = [
  "channels",
  "duration_ms",
  "loopable",
  "loudness_lufs",
  "sample_rate",
  "type",
] as const;

const SKIN_PRODUCTS: ReadonlySet<string> = new Set(["skin_image", "ui_image"]);

type Located = { slot_index: number; cell_id: string; slot_name: string; item: ExportSnapshotItem };

/** 每个槽的那一格（一槽一格一件）；不是一格的槽由册结构保证不出现，这里仍按格列出。 */
function cellsOf(snapshot: ExportSnapshot): Located[] {
  return snapshot.slots.flatMap((slot, slot_index) =>
    slot.cells.map((c) => ({ slot_index, cell_id: c.cell_id, slot_name: slot.name, item: c.item })),
  );
}

const problem = (cell: Located, code: string, message: string): ExportProblem => ({
  slot_index: cell.slot_index,
  cell_id: cell.cell_id,
  code,
  message: `槽 ${cell.slot_name}：${message}`,
});

const only = (item: ExportSnapshotItem, names: readonly string[]) =>
  Object.fromEntries(names.flatMap((n) => (item.attributes[n] === undefined ? [] : [[n, item.attributes[n]]])));

const rotation = /\.\d+$/;

/**
 * 零件套（B2-0013）：槽 `<基>` 与 `<基>.<零件>`（基本身也是包里的槽，轮换后缀 `.n` 不算零件）是一套零件，必须来自
 * 同一次生成：套里的件要么都没有 `assembly`，要么都有且相同；混用即拒绝。
 */
export function assemblyProblems(all: readonly Located[]): ExportProblem[] {
  const cells = all.filter((c) => !rotation.test(c.slot_name));
  const base = (name: string) => name.replace(rotation, "");
  const names = new Set(cells.map((c) => base(c.slot_name)));
  const groups = new Map<string, Located[]>();
  for (const cell of cells) {
    const slot = base(cell.slot_name);
    const parent = slot.includes(".") ? slot.slice(0, slot.lastIndexOf(".")) : undefined;
    const key = parent !== undefined && names.has(parent) ? parent : slot;
    groups.set(key, [...(groups.get(key) ?? []), cell]);
  }
  return [...groups].flatMap(([key, group]) => {
    if (group.length < 2) return [];
    const values = group.map((c) => c.item.attributes.assembly);
    if (values.every((v) => v === undefined) || values.every((v) => v === values[0])) return [];
    return group.map((cell) =>
      problem(
        cell,
        "ASSEMBLY_MIXED",
        `零件套「${key}」的件不是同一次生成的（assembly ${String(cell.item.attributes.assembly ?? "无")}）`,
      ),
    );
  });
}

function pack(
  snapshot: ExportSnapshot,
  cells: readonly Located[],
  extension: string,
  attributes: (cell: Located) => PackFileInput["attributes"],
): ExportOutput {
  const files = cells.map((cell) => ({
    slot: cell.slot_name,
    path: `${cell.slot_name}.${extension}`,
    item_id: cell.item.item_id,
    sha256: cell.item.sha256,
    media_type: cell.item.media_type,
    size_bytes: cell.item.content.byteLength,
    attributes: attributes(cell),
  }));
  const contents: ExportFile[] = cells.map((cell) => ({
    name: `${cell.slot_name}.${extension}`,
    media_type: cell.item.media_type,
    bytes: cell.item.content,
  }));
  return { files: [packManifestFile(snapshot, files), ...contents] };
}

/** `bead-bus2.skin`：每槽 `<槽名>.png`；带出锚点、帧宽、帧高（`frame_height` = 高 ÷ 层数）与九宫格边距。 */
export function exportSkinPack(snapshot: ExportSnapshot): ExportOutput {
  const cells = cellsOf(snapshot);
  const problems = [
    ...cells.flatMap((c) =>
      SKIN_PRODUCTS.has(c.item.product)
        ? []
        : [problem(c, "NOT_A_SKIN", `件是 ${c.item.product}，皮肤包只收皮肤图与界面图`)],
    ),
    ...assemblyProblems(cells),
  ];
  if (problems.length > 0) return { problems };
  return pack(snapshot, cells, "png", (cell) => {
    const attributes = only(cell.item, SKIN_PACK_ATTRIBUTES);
    const { height, layers } = cell.item.attributes;
    const frameHeight = typeof height === "number" ? height / (Array.isArray(layers) ? layers.length : 1) : undefined;
    return frameHeight === undefined ? attributes : { ...attributes, frame_height: frameHeight };
  });
}

/** `bead-bus2.audio`：每槽 `<槽名>.wav`，只收规范件，原样导出。 */
export function exportAudioPack(snapshot: ExportSnapshot): ExportOutput {
  const cells = cellsOf(snapshot);
  const problems = cells.flatMap((c) => {
    if (c.item.product !== "audio") return [problem(c, "NOT_AUDIO", `件是 ${c.item.product}，音频包只收音频`)];
    if (c.item.attributes.canonical !== true || c.item.media_type !== "audio/wav")
      return [problem(c, "NOT_CANONICAL", "不是规范件（48 kHz 16 位 PCM WAV），先规整")];
    return [];
  });
  if (problems.length > 0) return { problems };
  return pack(snapshot, cells, "wav", (cell) => only(cell.item, AUDIO_PACK_ATTRIBUTES));
}
