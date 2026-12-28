// 组图（ADR-0042 §4、§6，M11 阶段 2a++）：一关的车、小人、托盘，或一辆车的整车与零件，在一张透明底大图里按网格一起画，
// 画风与比例才一致。组图 `asset_sheet` 是一件：原件是整张图，布局清单写在 `GIVEN` 属性里（行列、每格的目标产品与槽、
// 锚点、键色）。切分按连通域归格（SDK `sliceSheet`），每块落成一件皮肤图或界面图，来源角色 `sliced_from` 指向组图；
// 一个生产 Job 只产一种产品，所以切分是两个 Job：切出皮肤图的、切出界面图的，各取目标产品对得上的格。

import {
  type AttributeDeclaration,
  type AttributeValues,
  choice,
  defineComputeTask,
  defineJob,
  defineProduct,
  type GameContext,
  type InputItem,
  itemRef,
  type ProductionOutput,
  parseAnchor,
  REPORT_MEDIA_TYPE,
  type ReportBlock,
  z,
} from "@erp4/sdk";
import {
  type Canvas,
  contentBox,
  cropImage,
  decodePng,
  encodePng,
  type FitAnchor,
  fitContain,
  GRID_MAX,
  type GridLayout,
  type GridSpan,
  gridLayout,
  gridToStrip,
  NINE_SLICE_PROCESS,
  nineSliceFit,
  PngError,
  pickGrid,
  RESIZE_PROCESS,
  resizeRgba,
  SHEET_DEFAULTS,
  SHEET_SLICE_PROCESS,
  type SheetSliceResult,
  type SlicePiece,
  sliceSheet,
} from "@erp4/sdk/png";
import { JOB_NAMESPACE } from "../../shared/game.ts";
import { IMAGES_GENERATE } from "../art/jobs.ts";
import { type ConclusionRow, conclusionTable, step } from "../art/report-parts.ts";
import {
  contentUsage,
  inheritedProductionUsageParam,
  productionUsageAttribute,
  productionUsageParam,
} from "../content-usage.ts";
import { styledPrompt } from "../style/content.ts";
import {
  REFERENCE_ROLE,
  readSpecified,
  referencePlan,
  SKIN_ROLE,
  type SpecifiedRole,
  specifiedParams,
  specifiedProblems,
} from "../style/specified.ts";
import { workContext } from "../work.ts";
import { skinClassificationOf, skinClassificationParams } from "./classification.ts";
import { FRAME_SIDE_MAX, measureStrip, SLOT_NAME } from "./content.ts";
import {
  buyGrid,
  CANVASES,
  FitAnchorChoice,
  FitAnchorParam,
  type GridPurchase,
  generateStep,
  layeredRow,
  nineSliceJudgement,
  nineSliceRow,
  prepareBought,
  processText,
  type ReportStyle,
  readStyle,
  report,
  reportStyle,
  residualMax,
} from "./index.ts";
import {
  AnchorsParam,
  anchorNames,
  anchorProblems,
  anchorsStep,
  frameAnchors,
  KeyParam,
  type KeyParams,
  keyPrompt,
  layerStrip,
  splitStep,
} from "./layered.ts";
import { targetProblem } from "./target.ts";

/** 组图提示词的上限（只对组图；其余 Job 仍按生图上限）。 */
export const SHEET_PROMPT_MAX = 2500;
/** 一张组图最多几格（网格 `GRID_MAX` × `GRID_MAX`）。 */
export const SHEET_CELLS_MAX = GRID_MAX * GRID_MAX;
/** 组图切出的块能落成的产品。 */
export const SHEET_PRODUCTS = ["skin_image", "ui_image"] as const;
type SheetProduct = (typeof SHEET_PRODUCTS)[number];

const CELL_PATTERN = /^(skin_image|ui_image):([A-Za-z0-9_-][A-Za-z0-9_.-]{0,79})$/;
const SHEET_ANCHOR_PATTERN = /^([A-Za-z0-9_-][A-Za-z0-9_.-]{0,79}):(.+)$/;

export interface SheetCell {
  readonly product: SheetProduct;
  readonly slot: string;
}

export const parseCell = (text: string): SheetCell | null => {
  const match = CELL_PATTERN.exec(text);
  return match === null ? null : { product: match[1] as SheetProduct, slot: match[2] as string };
};
export const formatCell = (cell: SheetCell) => `${cell.product}:${cell.slot}`;

/** 一格的跨度：横跨几列、纵跨几行（默认 1 × 1）；组图里的底条、长车这类宽件占多格。 */
export interface CellSpan {
  readonly columns: number;
  readonly rows: number;
}
const SPAN_PATTERN = /^([1-4])x([1-4])$/;
export const formatSpan = (span: CellSpan) => `${span.columns}x${span.rows}`;
export function parseSpan(text: string): CellSpan | null {
  const match = SPAN_PATTERN.exec(text);
  return match === null ? null : { columns: Number(match[1]), rows: Number(match[2]) };
}

/**
 * 把各格按顺序摆进网格：每格从下一个空位开始（先行后列），占 `columns × rows` 个位；摆不下（出界或压到前面的格）即问题，
 * 不跳过空位去找别处（免得位置难以预期）。返回每格的起始位（从 0 起）。
 */
export function placeCells(
  spans: readonly CellSpan[],
  grid: { readonly columns: number; readonly rows: number },
): { slots: number[]; problems: string[] } {
  const used = new Array<boolean>(grid.columns * grid.rows).fill(false);
  const [slots, problems]: [number[], string[]] = [[], []];
  let cursor = 0;
  spans.forEach((span, i) => {
    while (cursor < used.length && used[cursor]) cursor++;
    const [col, row] = [cursor % grid.columns, Math.floor(cursor / grid.columns)];
    const free =
      cursor < used.length &&
      col + span.columns <= grid.columns &&
      row + span.rows <= grid.rows &&
      Array.from({ length: span.rows }, (_, r) =>
        Array.from({ length: span.columns }, (_, c) => used[(row + r) * grid.columns + col + c] === false).every(
          Boolean,
        ),
      ).every(Boolean);
    if (!free) {
      problems.push(
        `第 ${i + 1} 个物体（${formatSpan(span)}）在第 ${cursor + 1} 格放不下（网格 ${grid.columns} × ${grid.rows}）`,
      );
      return;
    }
    for (let r = 0; r < span.rows; r++)
      for (let c = 0; c < span.columns; c++) used[(row + r) * grid.columns + col + c] = true;
    slots.push(cursor);
  });
  return { slots, problems };
}

const areaOf = (spans: readonly CellSpan[]) => spans.reduce((sum, s) => sum + s.columns * s.rows, 0);
const WHOLE: CellSpan = { columns: 1, rows: 1 };
/** 组图格的跨度表（没写的算 1 × 1），与格同序。 */
const spansOfCells = (cells: readonly { readonly span?: CellSpan | undefined }[]) => cells.map((c) => c.span ?? WHOLE);
const gridSpans = (spans: readonly CellSpan[], slots: readonly number[]): GridSpan[] =>
  spans.flatMap((span, i) =>
    span.columns === 1 && span.rows === 1 ? [] : [{ cell: slots[i] as number, columns: span.columns, rows: span.rows }],
  );
/** 每个位应有几块：有物体的起始位 1，其余（空位、被并入的位）0。 */
const expectedSlots = (slots: readonly number[], total: number) =>
  Array.from({ length: total }, (_, i) => (slots.includes(i) ? 1 : 0));

/** 组图锚点 `槽:名字@x,y`（按该块的内容框，0–1）。 */
export function parseSheetAnchor(text: string): { slot: string; anchor: string } | null {
  const match = SHEET_ANCHOR_PATTERN.exec(text);
  if (match === null || parseAnchor(match[2] as string) === null) return null;
  return { slot: match[1] as string, anchor: match[2] as string };
}

// ---- 产品 --------------------------------------------------------------------------------------------------------

const gridSide = (name: string, title: string): AttributeDeclaration => ({
  name,
  title,
  type: "INTEGER",
  constraints: { min: 1, max: GRID_MAX },
  required: true,
  source: "GIVEN",
  key: true,
});

const sheetAttributes: AttributeDeclaration[] = [
  {
    name: "label",
    title: "名称",
    type: "STRING",
    constraints: { min_length: 1, max_length: 80 },
    required: true,
    source: "GIVEN",
    description: "这张组图画的是什么（如 第 1 关的车）",
  },
  gridSide("columns", "列"),
  gridSide("rows", "行"),
  {
    name: "cells",
    title: "格",
    type: "LIST",
    item_type: "STRING",
    constraints: { min_items: 1, max_items: SHEET_CELLS_MAX, min_length: 3, max_length: 100 },
    required: true,
    source: "GIVEN",
    description: "按格顺序（先行后列）每格一条「产品:目标槽」，如 skin_image:car.body；格数少于行 × 列时余下的格空着",
  },
  {
    name: "spans",
    title: "跨度",
    type: "LIST",
    item_type: "STRING",
    constraints: { min_items: 1, max_items: SHEET_CELLS_MAX, min_length: 3, max_length: 3 },
    required: false,
    source: "GIVEN",
    description: "与「格」同序，每格一条「列x行」（如 2x1 = 横跨两列）；只在有跨格的宽件时写，没写的格都是 1x1",
  },
  {
    name: "anchors",
    title: "锚点",
    type: "LIST",
    item_type: "STRING",
    constraints: { min_items: 1, max_items: 64, min_length: 7, max_length: 160 },
    required: false,
    source: "GIVEN",
    description: "槽:名字@x,y，按该块的内容框（0–1，原点左上）；切分时换算成帧坐标",
  },
  {
    name: "key_color",
    title: "键色",
    type: "STRING",
    constraints: { min_length: 7, max_length: 7 },
    required: false,
    source: "GIVEN",
    description: "画成这个纯色的部分在切分时拆成明暗、细节、高光三层（只对游戏美术图）",
  },
  {
    name: "assembly",
    title: "零件套",
    type: "STRING",
    constraints: { min_length: 1, max_length: 80 },
    required: false,
    source: "GIVEN",
    description: "切出的游戏美术图都带上这个套名",
  },
  {
    name: "width",
    title: "宽",
    type: "INTEGER",
    constraints: { min: 1, max: FRAME_SIDE_MAX },
    required: true,
    source: "MEASURED",
    unit: "px",
  },
  {
    name: "height",
    title: "高",
    type: "INTEGER",
    constraints: { min: 1, max: FRAME_SIDE_MAX },
    required: true,
    source: "MEASURED",
    unit: "px",
  },
  { name: "alpha", title: "透明", type: "BOOLEAN", required: true, source: "MEASURED" },
];

/** 原件能解码；格数放得进网格、每格格式对、槽不重复；锚点格式对、指向有的槽。 */
export function validateAssetSheet(bytes: Uint8Array, attributes: AttributeValues): string[] {
  const problems: string[] = [];
  try {
    decodePng(bytes);
  } catch (error) {
    if (!(error instanceof PngError)) throw error;
    problems.push(`不是可用的 PNG：${error.message}`);
  }
  const { columns, rows, cells, anchors, spans } = attributes;
  if (!Array.isArray(cells)) return problems;
  if (typeof columns === "number" && typeof rows === "number" && cells.length > columns * rows)
    problems.push(`${cells.length} 格放不进 ${columns} × ${rows}`);
  if (Array.isArray(spans)) {
    const parsedSpans = spans.map((t) => parseSpan(String(t)));
    if (spans.length !== cells.length) problems.push(`跨度 ${spans.length} 条，格是 ${cells.length} 个`);
    else if (parsedSpans.some((x) => x === null)) problems.push("跨度格式不对（列x行，各 1–4）");
    else if (typeof columns === "number" && typeof rows === "number")
      problems.push(...placeCells(parsedSpans as CellSpan[], { columns, rows }).problems);
  }
  const parsed = cells.map((c) => parseCell(String(c)));
  const bad = cells.filter((_, i) => parsed[i] === null);
  if (bad.length > 0) problems.push(`格的格式不对（产品:目标槽）：${bad.join("、")}`);
  const slots = parsed.flatMap((c) => (c === null ? [] : [c.slot]));
  if (new Set(slots).size !== slots.length) problems.push("目标槽有重复");
  if (Array.isArray(anchors)) {
    const seen = new Set<string>();
    for (const text of anchors) {
      const a = parseSheetAnchor(String(text));
      if (a === null) problems.push(`锚点格式不对（槽:名字@x,y）：${String(text)}`);
      else if (!slots.includes(a.slot)) problems.push(`锚点指向没有的槽：${String(text)}`);
      else {
        const key = `${a.slot}:${parseAnchor(a.anchor)?.name}`;
        if (seen.has(key)) problems.push(`锚点名字有重复：${String(text)}`);
        seen.add(key);
      }
    }
  }
  return problems;
}

export const assetSheet = defineProduct({
  id: "asset_sheet",
  title: "组图",
  description:
    "一张透明底大图按网格画多个物体（一关的车与小人、整车与零件），由组图切分落成一块一件的游戏美术图或界面图",
  attributes: [productionUsageAttribute, ...sheetAttributes],
  title_attribute: "label",
  summary_attributes: ["production_usage", "columns", "rows", "width", "height"],
  media: { content: ["image/png"], report: [REPORT_MEDIA_TYPE] },
  sources: [
    { role: "style", title: "画风", product: "style", required: true },
    {
      role: "derived_from_reference",
      title: "衍生自参考图",
      product: "reference_image",
      required: false,
      many: { min: 1, max: 2 },
      reference: true,
    },
    {
      role: "derived_from_skin",
      title: "衍生自游戏美术图",
      product: "skin_image",
      required: false,
      many: { min: 1, max: 2 },
      reference: true,
    },
  ].map((source) => ({ ...source, production_only: true })),
  validate_content: validateAssetSheet,
  measure_content: measureStrip,
  appearance: { icon: "APPSTORE", color: "CYAN" },
});

// ---- 组图生成 ----------------------------------------------------------------------------------------------------

const SHEET_SPECIFIED: readonly SpecifiedRole[] = [REFERENCE_ROLE, SKIN_ROLE];

const Cell = z.strictObject({
  target_product: choice({ skin_image: "游戏美术图", ui_image: "界面图" })
    .default("skin_image")
    .meta({ title: "目标产品" }),
  target_slot: z.string().regex(SLOT_NAME).meta({ title: "目标槽", description: "如 bus.hood、ui.button.play" }),
  prompt: z.string().min(1).max(200).meta({ title: "这一格", description: "这一格画什么（英文更稳）" }),
  anchors: AnchorsParam.optional(),
  span: z
    .strictObject({
      columns: z.int().min(1).max(GRID_MAX).meta({ title: "列" }),
      rows: z.int().min(1).max(GRID_MAX).meta({ title: "行" }),
    })
    .optional()
    .meta({
      title: "跨格",
      description: "这个物体占几格（底条、长车这类宽件）：横跨列数 × 纵跨行数，默认 1 × 1；按顺序从下一个空位起摆",
    }),
});

export const AssetSheetGenerateParams = z
  .strictObject({
    production_usage: productionUsageParam,
    label: z.string().min(1).max(80).meta({ title: "名称", description: "这张组图画的是什么；写进件的属性" }),
    alpha: z
      .boolean()
      .default(true)
      .meta({ title: "透明底", description: "不透明底覆盖整张图，需铺满所有格并按格切分。" }),
    style: itemRef("style").meta({ title: "画风", description: "带着画风的参考图生图，前缀与禁止事项并入提示词" }),
    prompt: z.string().min(1).max(600).meta({
      title: "整体",
      description: "这些物体共有的视角、光照与用途（英文更稳），如 toy cars seen from the front above",
    }),
    cells: z
      .array(Cell)
      .min(1)
      .max(SHEET_CELLS_MAX)
      .meta({ title: "格", description: "按顺序一格一个物体（先行后列）" }),
    grid: z
      .strictObject({
        columns: z.int().min(1).max(GRID_MAX).meta({ title: "列" }),
        rows: z.int().min(1).max(GRID_MAX).meta({ title: "行" }),
      })
      .optional()
      .meta({
        title: "生成网格",
        description: "留空时按素材数量自动安排，手动设置时须放得下全部素材。",
        "x-parameter-role": "TUNING",
      }),
    key: KeyParam.optional().meta({ ...KeyParam.meta(), "x-parameter-role": "TUNING" }),
    assembly: z
      .string()
      .regex(SLOT_NAME)
      .optional()
      .meta({ title: "零件套", description: "切出的游戏美术图都带上这个套名。", "x-parameter-role": "TUNING" }),
    quality: choice({ low: "低（最便宜）", medium: "中", high: "高" }).default("medium").meta({ title: "生图质量" }),
    ...specifiedParams(SHEET_SPECIFIED),
  })
  .superRefine((p, issue) => {
    for (const { path, message } of specifiedProblems(p, SHEET_SPECIFIED))
      issue.addIssue({ code: "custom", path: [path], message });
    const slots = p.cells.map((c) => c.target_slot);
    if (new Set(slots).size !== slots.length)
      issue.addIssue({ code: "custom", path: ["cells"], message: "目标槽有重复" });
    const spans = spansOfCells(p.cells);
    const layout = sheetLayout(p);
    if (!p.alpha && layout.columns * layout.rows !== areaOf(spans))
      issue.addIssue({ code: "custom", path: ["grid"], message: "不透明组图请铺满全部格子" });
    if (p.grid !== undefined && p.grid.columns * p.grid.rows < areaOf(spans))
      issue.addIssue({ code: "custom", path: ["grid"], message: `网格放不下 ${areaOf(spans)} 格` });
    else
      for (const message of placeCells(spans, sheetLayout(p)).problems)
        issue.addIssue({ code: "custom", path: ["cells"], message });
    p.cells.forEach((cell, i) => {
      const problem = targetProblem(cell.target_slot, cell.target_product, 1);
      if (problem) issue.addIssue({ code: "custom", path: ["cells", i, "target_slot"], message: problem });
      for (const message of anchorProblems(cell.anchors))
        issue.addIssue({ code: "custom", path: ["cells", i, "anchors"], message });
    });
  });
type SheetParams = z.output<typeof AssetSheetGenerateParams>;

/**
 * 组图的画布档位：在皮肤图的三档前加 1536 × 1536。格形状一样时先选它（档位按顺序比，平局取先到的），所以 2 × 2、3 × 3
 * 这类方网格每格更大；横条、竖条照旧选长方形画布。普通皮肤图不加这一档，免得每张都按大图付费。
 */
export const SHEET_CANVASES: readonly Canvas[] = [{ width: 1536, height: 1536 }, ...CANVASES];

/** 网格：指定了就挑格最接近方的画布档位，否则连行列一起挑（格按方的挑）。 */
export function sheetLayout(p: Pick<SheetParams, "cells" | "grid">): GridLayout {
  if (p.grid === undefined) return pickGrid(areaOf(spansOfCells(p.cells)), 1, SHEET_CANVASES);
  const { columns, rows } = p.grid;
  const off = (layout: GridLayout) => Math.abs(Math.log(layout.cell.width / layout.cell.height));
  return SHEET_CANVASES.map((canvas) => gridLayout(columns, rows, canvas)).reduce((best, next) =>
    off(next) < off(best) - 1e-12 ? next : best,
  );
}

/**
 * 组图提示词（分节：参考的作用、格内容、统一视角与光照、背景、禁止项，再加键色指令）；画风前缀与禁止事项由
 * `styledPrompt` 并入。
 */
export function sheetPrompt(
  p: Pick<SheetParams, "cells" | "prompt" | "key" | "assembly"> & { alpha?: boolean },
  layout: GridLayout,
  references: { readonly specified: number; readonly style: number },
): string {
  const total = layout.columns * layout.rows;
  const spans = spansOfCells(p.cells);
  const { slots } = placeCells(spans, layout);
  const number = (slot: number) => slot + 1;
  const covered = new Set(slots.flatMap((slot, i) => cellsOf(slot, spans[i] as CellSpan, layout)));
  const empty = Array.from({ length: total }, (_, i) => i).filter((i) => !covered.has(i));
  const first =
    references.specified === 1
      ? "the first reference image shows"
      : `the first ${references.specified} reference images show`;
  return [
    ...(references.specified > 0
      ? [
          `REFERENCE ROLE: ${first} the exact subject the cells derive from (keep its shape, proportions, colors and viewpoint)${references.style > 0 ? "; the rest set the art style only" : ""}.`,
        ]
      : references.style > 0
        ? [
            "REFERENCE ROLE: the reference images set the art style only (rendering, palette, lighting); do not copy their subjects or layout.",
          ]
        : []),
    `SHEET: ${layout.columns} × ${layout.rows} grid of equal invisible cells, read left to right, top to bottom.`,
    "CELL CONTENTS:",
    ...p.cells.map((cell, i) => {
      const span = spans[i] as CellSpan;
      const area = cellsOf(slots[i] as number, span, layout).map(number);
      return span.columns * span.rows === 1
        ? `Cell ${area[0]}: ${cell.prompt}`
        : `Cells ${area.join(", ")} (ONE wide object spanning all of them, drawn across the inner grid lines, centred in that block): ${cell.prompt}`;
    }),
    ...(empty.length > 0 ? [`Cells ${empty.map(number).join(", ")}: completely empty.`] : []),
    `SHARED VIEW & LIGHT: ${p.prompt}. Same camera, scale and light in every cell; each object whole and centred with margin.`,
    ...(p.assembly
      ? [
          "Separate component parts of one assembly, consistent proportions and orientation. Keep each part isolated in its assigned area.",
        ]
      : []),
    p.alpha === false ? "BACKGROUND: opaque, uniform, untextured." : "BACKGROUND: transparent; no ground or shadow.",
    "FORBIDDEN: grid lines, borders, labels, text, extra objects, objects crossing into another cell.",
    ...(p.key === undefined ? [] : [keyPrompt(p.key)]),
  ].join("\n");
}

/** 一个物体（起始位 `slot`、跨度 `span`）占的全部位（从 0 起）。 */
const cellsOf = (slot: number, span: CellSpan, layout: { readonly columns: number }): number[] =>
  Array.from({ length: span.rows }, (_, r) =>
    Array.from({ length: span.columns }, (_, c) => slot + r * layout.columns + c),
  ).flat();

const percent = (v: number) => `${(v * 100).toFixed(1)}%`;
const boxOf = (b: { x: number; y: number; width: number; height: number }) =>
  `${b.width} × ${b.height}（@${b.x},${b.y}）`;

/** 一个物体在网格里的位置：目标、起始位（从 0 起）、占的全部位。 */
interface Placed {
  readonly cell: SheetCell;
  readonly slot: number;
  readonly area: readonly number[];
}

/** 组图的格按跨度摆进网格（摆不下抛错：入口都已校验过）。 */
function placeAll(cells: readonly SheetCell[], spans: readonly CellSpan[], grid: { columns: number; rows: number }) {
  const { slots, problems } = placeCells(spans, grid);
  if (problems.length > 0) throw new Error(`asset sheet cells do not fit the grid: ${problems.join("; ")}`);
  const placed: Placed[] = cells.map((cell, i) => ({
    cell,
    slot: slots[i] as number,
    area: cellsOf(slots[i] as number, spans[i] as CellSpan, grid),
  }));
  return { slots, placed, spans: gridSpans(spans, slots) };
}

/** 切分读数：问题、每格的块数与丢掉的碎片、每块的包围盒与是否越格。 */
function sliceStep(
  title: string,
  result: SheetSliceResult,
  placed: readonly Placed[],
  extra: readonly ReportBlock[] = [],
): ReportBlock {
  const { clean, options } = result;
  return step(
    title,
    result.problems.length === 0
      ? `${result.pieces.length} 块，清雾 ${clean.haze_cleared} 像素，${clean.lifted} 像素抬成不透明`
      : `件数不符：${result.problems.join("；")}`,
    [
      {
        kind: "TABLE",
        title: "工序",
        columns: [
          { key: "field", label: "项" },
          { key: "value", label: "值" },
        ],
        rows: [
          { field: "工序", value: processText(SHEET_SLICE_PROCESS) },
          {
            field: "参数",
            value: `雾 alpha ≤ ${options.haze_alpha}、实心 ≥ ${options.solid_alpha}、边缘 ${options.edge_radius} px、≥ ${options.opaque_alpha} 抬成不透明、最小面积 ${options.min_area}、碎片比例 ${options.fragment_ratio}、留边 ${options.padding} px、缩放 ${options.scale}`,
          },
          { field: "透明占比", value: percent(clean.transparent_share) },
        ],
      },
      {
        kind: "TABLE",
        title: "各格",
        columns: [
          { key: "cell", label: "格" },
          { key: "target", label: "目标" },
          { key: "pieces", label: "块数" },
          { key: "box", label: "内容框" },
          { key: "crosses", label: "越格" },
          { key: "dropped", label: "丢掉的碎片（面积）" },
        ],
        rows: result.cells.map((c) => {
          const piece = result.pieces.find((p) => p.cell === c.cell);
          const owner = placed.find((x) => x.area.includes(c.cell));
          return {
            cell: c.cell + 1,
            target:
              owner === undefined
                ? "空格"
                : owner.slot === c.cell
                  ? formatCell(owner.cell)
                  : `并入第 ${owner.slot + 1} 格的跨格物体`,
            pieces: c.pieces,
            box: piece === undefined ? "—" : `${boxOf(piece.content)}${piece.split ? "，在格线处劈开" : ""}`,
            crosses: piece === undefined ? "—" : piece.crosses ? "是" : "否",
            dropped: [...c.dropped.map(String), ...(c.noise > 0 ? [`噪点 ${c.noise} 处`] : [])].join("、") || "—",
          };
        }),
      },
      ...extra,
    ],
  );
}

export const assetSheetGenerate = defineJob({
  type: `${JOB_NAMESPACE}.asset_sheet_generate`,
  title: "AI 组图与零件套生成",
  description: "生成整张组图，填写套名可制作成套零件。试切后可反复调整切分方式、尺寸和锚点，无需再次生图。",
  kind: "PRODUCTION",
  product: "asset_sheet",
  max_items: 1,
  execution: "ORCHESTRATED",
  inputs: ["style", ...SHEET_SPECIFIED.map((r) => r.role)],
  child_types: [IMAGES_GENERATE],
  paid: true,
  errors: [
    "PIXEL_BUS_USAGE_NOT_ALLOWED",
    "PIXEL_BUS_NO_CANDIDATE",
    "PIXEL_BUS_PROMPT_TOO_LONG",
    "PIXEL_BUS_REFERENCE_UNUSABLE",
  ],
  params: AssetSheetGenerateParams,
  examples: [
    {
      title: "两格组图（需选择画风）",
      params: {
        label: "海岸车队",
        style: "示例画风件",
        prompt: "同一视角的黏土小巴",
        cells: [
          { target_slot: "study.bus", prompt: "蓝色巴士" },
          { target_slot: "study.van", prompt: "白色面包车" },
        ],
      },
    },
  ],
  timeout_ms: 600_000,
  async run(ctx, params) {
    const styled = await readStyle(ctx);
    const specified = await readSpecified(ctx, params, SHEET_SPECIFIED);
    params = {
      ...params,
      production_usage: contentUsage(params.production_usage, [styled.item, ...styled.references, ...specified]),
    };
    const plan = referencePlan(specified, styled.references);
    const layout = sheetLayout(params);
    const prompt = styledPrompt(
      styled.content,
      sheetPrompt(params, layout, { specified: plan.specifiedCount, style: plan.images.length - plan.specifiedCount }),
    );
    if (prompt.length > SHEET_PROMPT_MAX)
      return ctx.fail("PIXEL_BUS_PROMPT_TOO_LONG", `组图提示词 ${prompt.length} 字，上限 ${SHEET_PROMPT_MAX}`);
    const bought = await buyGrid(ctx, prompt, layout, { alpha: params.alpha, quality: params.quality }, plan);
    return async (compute: GameContext<unknown>["compute"]) => {
      return compute(sheetGenerateTask, {
        params,
        prompt,
        layout,
        purchase: { ...bought, bytes: Uint8Array.from(bought.bytes) },
        styled: reportStyle(styled),
      });
    };
  },
});

type SheetGenerateInput = {
  params: z.output<typeof AssetSheetGenerateParams>;
  prompt: string;
  layout: GridLayout;
  purchase: GridPurchase;
  styled: ReportStyle | null;
};
export const sheetGenerateTask = defineComputeTask<SheetGenerateInput, ProductionOutput>({
  id: JOB_NAMESPACE + ".sheet_process",
  file: import.meta.url,
  export: "sheetGenerateWork",
  transfer: ({ purchase }) => [purchase.bytes.buffer as ArrayBuffer],
});
export function sheetGenerateWork({ params, prompt, layout, purchase, styled }: SheetGenerateInput): ProductionOutput {
  const bought = prepareBought(purchase, layout, params.alpha);
  const cells: SheetCell[] = params.cells.map((c) => ({ product: c.target_product, slot: c.target_slot }));
  const cellSpans = spansOfCells(params.cells);
  const layoutPlaced = placeAll(cells, cellSpans, layout);
  const trial = sliceSheet(bought.image, {
    mode: params.alpha ? "components" : "grid",
    columns: layout.columns,
    rows: layout.rows,
    expected: expectedSlots(layoutPlaced.slots, layout.columns * layout.rows),
    spans: layoutPlaced.spans,
  });
  const anchors = params.cells.flatMap((c) => (c.anchors ?? []).map((a) => `${c.target_slot}:${a}`));
  const crossing = trial.pieces.filter((p) => p.crosses).length;
  const blocks: ReportBlock[] = [
    conclusionTable([
      {
        item: "格",
        requirement: `${cells.length} 格（${layout.columns} × ${layout.rows}）`,
        measured: trial.problems.length === 0 ? `${trial.pieces.length} 块` : trial.problems.join("；"),
        verdict: trial.problems.length === 0 ? "通过" : "请检查原图，分离部件可选择按格切分",
      },
      {
        item: "越格",
        requirement: "不越格",
        measured: `${crossing} 块`,
        verdict: crossing === 0 ? "通过" : "注意（按重心归格，仍可切）",
      },
    ]),
    generateStep(prompt, bought, styled, layout, params.quality),
    sliceStep(params.alpha ? "试切" : "按格试切", trial, layoutPlaced.placed),
  ];
  return {
    items: [
      {
        attributes: {
          label: params.label,
          production_usage: params.production_usage,
          columns: layout.columns,
          rows: layout.rows,
          cells: cells.map(formatCell),
          ...(layoutPlaced.spans.length === 0 ? {} : { spans: cellSpans.map(formatSpan) }),
          ...(anchors.length === 0 ? {} : { anchors }),
          ...(params.key === undefined ? {} : { key_color: params.key.color }),
          ...(params.assembly === undefined ? {} : { assembly: params.assembly }),
        },
        content: { bytes: encodePng(bought.image), media_type: "image/png" },
        report: report(blocks),
      },
    ],
  };
}

// ---- 组图切分 ----------------------------------------------------------------------------------------------------

interface ReadSheet {
  readonly item: InputItem;
  readonly cells: readonly SheetCell[];
  /** 每格在网格里的位置（含跨格）。 */
  readonly placed: readonly Placed[];
  readonly anchors: readonly string[];
  readonly keyColor: string | null;
  readonly assembly: string | null;
  readonly result: SheetSliceResult;
}

type FailContext = { fail(code: string, message: string): never };

/** 读组图并切开；件数不符即失败（问题写进错误详情）。 */
const cutMode = choice({ components: "自动识别轮廓", grid: "按格切分" }).default("components").meta({
  title: "切分方式",
  description: "默认一格一个主体。同格有分离部件或使用不透明底时，按格保留全部部件，越界部分会被切开。",
});
function readSheet(
  ctx: FailContext,
  item: InputItem,
  padding: number,
  scale: number,
  mode: z.output<typeof cutMode>,
): ReadSheet {
  const a = item.attributes;
  if (a.alpha === false) {
    if (mode !== "grid") ctx.fail("PIXEL_BUS_SHEET_UNMET", "不透明组图请按格切分");
    padding = 0;
  }
  const [columns, rows] = [Number(a.columns), Number(a.rows)];
  const cells = (a.cells as readonly string[]).map((c) => parseCell(c) as SheetCell);
  for (const cell of cells) {
    const message = targetProblem(cell.slot, cell.product, 1);
    if (message) ctx.fail("PIXEL_BUS_SHEET_UNMET", message);
  }
  const layout = { columns, rows };
  const spans = Array.isArray(a.spans)
    ? (a.spans as string[]).map((t) => parseSpan(t) as CellSpan)
    : cells.map(() => WHOLE);
  const laid = placeAll(cells, spans, layout);
  const result = sliceSheet(
    decodePng(item.content),
    { ...layout, mode, expected: expectedSlots(laid.slots, columns * rows), spans: laid.spans },
    { padding, scale },
  );
  if (result.problems.length > 0)
    ctx.fail("PIXEL_BUS_SHEET_UNMET", `组图 ${columns} × ${rows} 切不开：${result.problems.join("；")}`);
  return {
    item,
    cells,
    placed: laid.placed,
    anchors: Array.isArray(a.anchors) ? (a.anchors as string[]) : [],
    keyColor: typeof a.key_color === "string" ? a.key_color : null,
    assembly: typeof a.assembly === "string" ? a.assembly : null,
    result,
  };
}

const anchorsOf = (sheet: ReadSheet, slot: string) =>
  sheet.anchors.flatMap((text) => {
    const a = parseSheetAnchor(text);
    return a !== null && a.slot === slot ? [a.anchor] : [];
  });

/** 本产品的格与它们的块（按格顺序）。 */
const piecesFor = (sheet: ReadSheet, product: SheetProduct) =>
  sheet.placed.flatMap(({ cell, slot }) => {
    const piece = sheet.result.pieces.find((p) => p.cell === slot);
    return cell.product === product && piece !== undefined ? [{ cell, piece }] : [];
  });

const sheetRef = itemRef("asset_sheet").meta({ title: "组图", description: "要切的组图件" });
const padding = z
  .int()
  .min(0)
  .max(256)
  .default(SHEET_DEFAULTS.padding)
  .meta({ title: "切分留边", description: "在素材轮廓外保留的原图像素数。", "x-parameter-role": "TUNING" });
const frameSide = (title: string) =>
  z.int().min(8).max(FRAME_SIDE_MAX).meta({ title, description: "交付尺寸（像素）" });

export const AssetSheetSliceParams = z
  .strictObject({
    production_usage: inheritedProductionUsageParam,
    sliced_from: sheetRef,
    mode: cutMode,
    item_classifications: z
      .array(
        z.strictObject({
          target_slot: z.string().regex(SLOT_NAME).meta({ title: "目标槽" }),
          ...skinClassificationParams,
        }),
      )
      .min(1)
      .max(SHEET_CELLS_MAX)
      .optional()
      .meta({ title: "逐件分类", description: "按目标槽填写游戏美术图的分类与主题；没列出的件不填分类" }),
    padding,
    scale: z
      .number()
      .min(0.05)
      .max(4)
      .default(1)
      .meta({ title: "缩放", description: "整张一个系数；给了统一帧尺寸时不用它" }),
    frame: z
      .strictObject({ width: frameSide("帧宽"), height: frameSide("帧高") })
      .optional()
      .meta({
        title: "统一帧尺寸",
        description: "每块放进同一尺寸的帧：整张取一个系数让最大的块放得下，底边居中（相对大小不变）",
      }),
    item_frames: z
      .array(
        z.strictObject({
          target_slot: z.string().regex(SLOT_NAME).meta({ title: "目标槽" }),
          width: frameSide("帧宽"),
          height: frameSide("帧高"),
          fit_anchor: FitAnchorChoice.optional(),
          anchors: AnchorsParam.optional().meta({
            title: "替换锚点",
            description: "覆盖原件的锚点，坐标相对本件内容框。",
          }),
        }),
      )
      .min(1)
      .max(SHEET_CELLS_MAX)
      .optional()
      .meta({
        title: "逐件帧尺寸",
        description:
          "个别件用自己的交付尺寸（盖过统一帧尺寸）：尺寸相同的件共用一个系数（相对大小不变），各尺寸互不影响；没列出的件用统一帧尺寸",
      }),
    fit_anchor: FitAnchorParam.meta({
      title: "内容对齐",
      description: "选择素材在帧中的对齐方式，逐件设置可覆盖此值。",
      "x-parameter-role": "TUNING",
    }),
    layers: z
      .boolean()
      .default(true)
      .meta({ title: "拆层", description: "组图带键色时按键色拆成明暗、细节、高光三层" }),
  })
  .superRefine((p, issue) => {
    const classifiedSlots = (p.item_classifications ?? []).map((c) => c.target_slot);
    if (new Set(classifiedSlots).size !== classifiedSlots.length)
      issue.addIssue({ code: "custom", path: ["item_classifications"], message: "目标槽有重复" });
    p.item_frames?.forEach((part, i) => {
      for (const message of anchorProblems(part.anchors))
        issue.addIssue({ code: "custom", path: ["item_frames", i, "anchors"], message });
    });
    const slots = (p.item_frames ?? []).map((f) => f.target_slot);
    if (new Set(slots).size !== slots.length)
      issue.addIssue({ code: "custom", path: ["item_frames"], message: "目标槽有重复" });
    if (p.item_frames !== undefined && p.frame === undefined)
      issue.addIssue({ code: "custom", path: ["frame"], message: "没列在逐件帧尺寸里的件要有统一帧尺寸" });
  });

/**
 * 帧尺寸：`sizes[i]` 是第 i 块的交付尺寸。尺寸相同的块共用一个系数（其中最紧的块刚好放下，相对大小不变），每块缩放后
 * 按锚点（`fit_anchor`，默认底边居中）放进帧；尺寸不同的块互不影响。返回每块的帧图与系数。
 */
function uniformFrames(
  blocks: readonly SlicePiece[],
  sizes: readonly { width: number; height: number }[],
  anchors: readonly FitAnchor[],
  opaque: boolean,
) {
  if (opaque) {
    const framed = blocks.map(({ image }, i) => {
      const size = sizes[i];
      if (!size) throw Error("Missing frame size");
      return gridToStrip(image, gridLayout(1, 1, image), {
        frames: 1,
        frame_width: size.width,
        frame_height: size.height,
        alpha: false,
        padding: 0,
      });
    });
    return { images: framed.map((f) => f.strip), factors: framed.map((f) => f.scale) };
  }
  // 块带切分留的透明边：先裁到内容框，锚点与系数才相对可见的内容（脚底才真正贴帧底）。
  const pieces = blocks.map((b) => {
    const box = contentBox(b.image);
    return { ...b, image: box === null ? b.image : cropImage(b.image, box) };
  });
  const key = (i: number) => `${sizes[i]?.width}x${sizes[i]?.height}`;
  const factors = new Map<string, number>();
  pieces.forEach((p, i) => {
    const { width, height } = sizes[i] as { width: number; height: number };
    factors.set(
      key(i),
      Math.min(factors.get(key(i)) ?? Number.POSITIVE_INFINITY, width / p.image.width, height / p.image.height),
    );
  });
  const images = pieces.map((p, i) => {
    const { width, height } = sizes[i] as { width: number; height: number };
    const factor = factors.get(key(i)) as number;
    return fitContain(
      resizeRgba(
        p.image,
        Math.max(1, Math.min(width, Math.round(p.image.width * factor))),
        Math.max(1, Math.min(height, Math.round(p.image.height * factor))),
      ),
      width,
      height,
      anchors[i],
    );
  });
  return { factors: images.map((_, i) => factors.get(key(i)) as number), images };
}

export const sliceSkinTask = defineComputeTask<
  { source: InputItem; params: z.output<typeof AssetSheetSliceParams> },
  ProductionOutput
>({
  id: JOB_NAMESPACE + ".assetSheetSlice",
  file: import.meta.url,
  export: "sliceSkinWork",
  transfer: ({ source }) => [source.content.buffer as ArrayBuffer],
});
export function sliceSkinWork({
  source,
  params,
}: {
  source: InputItem;
  params: z.output<typeof AssetSheetSliceParams>;
}): ProductionOutput {
  const ctx = workContext;

  const sheet = readSheet(ctx, source, params.padding, params.frame === undefined ? params.scale : 1, params.mode);
  const mine = piecesFor(sheet, "skin_image");
  if (mine.length === 0) return ctx.fail("PIXEL_BUS_SHEET_UNMET", "组图里没有目标为游戏美术图的格");
  const unknownClassifications = (params.item_classifications ?? []).filter(
    (c) => !mine.some((m) => m.cell.slot === c.target_slot),
  );
  if (unknownClassifications.length > 0)
    return ctx.fail(
      "PIXEL_BUS_SHEET_UNMET",
      `逐件分类里有组图里没有的游戏美术图槽：${unknownClassifications.map((c) => c.target_slot).join("、")}`,
    );
  const unknownFrames = (params.item_frames ?? []).filter((f) => !mine.some((m) => m.cell.slot === f.target_slot));
  if (unknownFrames.length > 0)
    return ctx.fail(
      "PIXEL_BUS_SHEET_UNMET",
      `逐件帧尺寸里有组图里没有的游戏美术图槽：${unknownFrames.map((f) => f.target_slot).join("、")}`,
    );
  const framed =
    params.frame === undefined
      ? null
      : uniformFrames(
          mine.map((m) => m.piece),
          mine.map((m) => {
            const own = params.item_frames?.find((f) => f.target_slot === m.cell.slot);
            return own ?? (params.frame as { width: number; height: number });
          }),
          mine.map(
            (m) => params.item_frames?.find((f) => f.target_slot === m.cell.slot)?.fit_anchor ?? params.fit_anchor,
          ),
          sheet.item.attributes.alpha === false,
        );
  const key =
    params.layers && sheet.keyColor !== null
      ? ({ color: sheet.keyColor, regions: "组图里画成键色的部分" } as KeyParams)
      : null;
  const sliced = sliceStep(params.mode === "grid" ? "按格切分" : "切分", sheet.result, sheet.placed, [
    {
      kind: "LIST",
      title: "尺寸",
      entries: [
        framed === null || params.frame === undefined
          ? `整张缩放 ${params.scale}，每块按自己的包围盒（含留边 ${sheet.result.options.padding} px）`
          : sheet.item.attributes.alpha === false
            ? "不透明底按每件帧比例居中裁满"
            : `统一帧 ${params.frame.width} × ${params.frame.height}${
                params.item_frames === undefined
                  ? `，整张系数 ${(framed.factors[0] as number).toFixed(4)}`
                  : `，另有 ${params.item_frames.length} 件按自己的帧尺寸（同尺寸的件共用一个系数）`
              }，${params.fit_anchor === "center" ? "水平垂直居中" : "底边居中"}（${processText(RESIZE_PROCESS)}）`,
      ],
    },
  ]);
  const items = mine.map(({ cell, piece }, i) => {
    const image = framed?.images[i] ?? piece.image;
    const layered = key === null ? null : layerStrip(image, key);
    const given = params.item_frames?.find((f) => f.target_slot === cell.slot)?.anchors ?? anchorsOf(sheet, cell.slot);
    const anchors = given.length === 0 ? null : frameAnchors(image, image.width, image.height, given);
    const rows: ConclusionRow[] = [
      {
        item: "块",
        requirement: `第 ${piece.cell + 1} 格 ${formatCell(cell)}`,
        measured: `包围盒 ${boxOf(piece.content)}，实心 ${piece.area} 像素`,
        verdict: piece.crosses ? "注意（越格）" : "通过",
      },
      {
        item: "帧",
        requirement: params.item_frames?.some((f) => f.target_slot === cell.slot) ? "逐件帧尺寸" : "—",
        measured: `${image.width} × ${image.height}`,
        verdict: "—",
      },
      ...(layered === null ? [] : [layeredRow(layered.layers, layered.readings.key_share)]),
    ];
    const blocks: ReportBlock[] = [
      conclusionTable(rows),
      sliced,
      ...(layered === null || key === null ? [] : [splitStep(key, layered.readings)]),
      ...(anchors === null ? [] : [anchorsStep(given, anchors)]),
    ];
    return {
      attributes: {
        target_slot: cell.slot,
        production_usage: contentUsage(params.production_usage, [source]),
        ...skinClassificationOf(params.item_classifications?.find((c) => c.target_slot === cell.slot) ?? {}),
        frames: 1,
        frame_width: image.width,
        ...(layered === null ? {} : { layers: [...layered.layers] }),
        ...(anchors === null ? {} : { anchors, anchor_names: anchorNames(anchors) }),
        ...(sheet.assembly === null ? {} : { assembly: sheet.assembly }),
      },
      content: { bytes: encodePng(layered?.image ?? image), media_type: "image/png" },
      report: report(blocks),
    };
  });
  return { items };
}

export const assetSheetSlice = defineJob({
  type: `${JOB_NAMESPACE}.asset_sheet_slice`,
  title: "组图切分（游戏美术图）",
  description: "从已有组图切出游戏美术图，按交付尺寸保存各件。支持统一缩放和键色拆层，无需再次生图。",
  kind: "PRODUCTION",
  product: "skin_image",
  max_items: SHEET_CELLS_MAX,
  execution: "LEAF",
  inputs: ["sliced_from"],
  errors: ["PIXEL_BUS_USAGE_NOT_ALLOWED", "PIXEL_BUS_SHEET_UNMET"],
  params: AssetSheetSliceParams,
  timeout_ms: 120_000,
  queue: "jobs.compute",
  async execute(ctx, params) {
    const source = await ctx.readInput("sliced_from");
    return ctx.compute(sliceSkinTask, {
      params,
      source: { ...source, content: Uint8Array.from(source.content) },
    });
  },
});

const sliceSide = (title: string) => z.int().min(0).max(1024).meta({ title });
const UiTarget = z
  .strictObject({
    target_slot: z.string().regex(SLOT_NAME).meta({ title: "目标槽" }),
    frame_width: frameSide("帧宽"),
    frame_height: frameSide("帧高"),
    slice: z
      .strictObject({ top: sliceSide("上"), right: sliceSide("右"), bottom: sliceSide("下"), left: sliceSide("左") })
      .meta({ title: "九宫格边距" }),
    residual_max: residualMax,
    fit_anchor: choice({ bottom: "底边居中（脚底）", center: "水平垂直居中（图标）" }).default("center").meta({
      title: "锚点",
      description: "边距全为 0（图标）时不做九宫格，等比放进帧、按锚点放置；界面图默认 center",
    }),
  })
  .superRefine((t, issue) => {
    if (t.slice.left + t.slice.right >= t.frame_width)
      issue.addIssue({ code: "custom", path: ["slice"], message: "左右边距之和要小于帧宽" });
    if (t.slice.top + t.slice.bottom >= t.frame_height)
      issue.addIssue({ code: "custom", path: ["slice"], message: "上下边距之和要小于帧高" });
  });

export const AssetSheetSliceUiParams = z
  .strictObject({
    production_usage: inheritedProductionUsageParam,
    sliced_from: sheetRef,
    mode: cutMode,
    padding,
    targets: z
      .array(UiTarget)
      .min(1)
      .max(SHEET_CELLS_MAX)
      .meta({ title: "交付规格", description: "组图里每个界面图槽一条：交付尺寸与九宫格边距" }),
  })
  .superRefine((p, issue) => {
    const slots = p.targets.map((t) => t.target_slot);
    if (new Set(slots).size !== slots.length)
      issue.addIssue({ code: "custom", path: ["targets"], message: "目标槽有重复" });
  });

export const sliceUiTask = defineComputeTask<
  { source: InputItem; params: z.output<typeof AssetSheetSliceUiParams> },
  ProductionOutput
>({
  id: JOB_NAMESPACE + ".assetSheetSliceUi",
  file: import.meta.url,
  export: "sliceUiWork",
  transfer: ({ source }) => [source.content.buffer as ArrayBuffer],
});
export function sliceUiWork({
  source,
  params,
}: {
  source: InputItem;
  params: z.output<typeof AssetSheetSliceUiParams>;
}): ProductionOutput {
  const ctx = workContext;

  const sheet = readSheet(ctx, source, params.padding, 1, params.mode);
  const mine = piecesFor(sheet, "ui_image");
  if (mine.length === 0) return ctx.fail("PIXEL_BUS_SHEET_UNMET", "组图里没有目标为界面图的格");
  const slots = mine.map((m) => m.cell.slot);
  const given = params.targets.map((t) => t.target_slot);
  const missing = slots.filter((s) => !given.includes(s));
  const unknown = given.filter((s) => !slots.includes(s));
  if (missing.length > 0 || unknown.length > 0)
    return ctx.fail(
      "PIXEL_BUS_SHEET_UNMET",
      [
        ...(missing.length === 0 ? [] : [`缺交付规格：${missing.join("、")}`]),
        ...(unknown.length === 0 ? [] : [`组图里没有这些界面图槽：${unknown.join("、")}`]),
      ].join("；"),
    );
  const sliced = sliceStep(params.mode === "grid" ? "按格切分" : "切分", sheet.result, sheet.placed);
  const items = mine.map(({ cell, piece }) => {
    const target = params.targets.find((t) => t.target_slot === cell.slot) as z.output<typeof UiTarget>;
    const { top, right, bottom, left } = target.slice;
    // 块带切分留的透明边：先裁到内容框再量边距与规整，边距才是相对可见的面板。
    const content = contentBox(piece.image);
    if (content === null) return ctx.fail("PIXEL_BUS_SHEET_UNMET", `${cell.slot} 的块没有内容`);
    const trimmed = cropImage(piece.image, content);
    const icon = top + right + bottom + left === 0;
    if (icon) {
      const image = fitContain(trimmed, target.frame_width, target.frame_height, target.fit_anchor);
      return {
        attributes: {
          target_slot: cell.slot,
          production_usage: contentUsage(params.production_usage, [source]),
          frames: 1,
          frame_width: target.frame_width,
          slice_top: 0,
          slice_right: 0,
          slice_bottom: 0,
          slice_left: 0,
        },
        content: { bytes: encodePng(image), media_type: "image/png" },
        report: report([
          conclusionTable([
            {
              item: "块",
              requirement: `第 ${piece.cell + 1} 格 ${formatCell(cell)}`,
              measured: `包围盒 ${boxOf(piece.content)}，实心 ${piece.area} 像素`,
              verdict: piece.crosses ? "注意（越格）" : "通过",
            },
          ]),
          sliced,
          step(
            "放进帧",
            `裁到内容框后等比放进 ${target.frame_width} × ${target.frame_height}，${target.fit_anchor === "center" ? "水平垂直居中" : "底边居中"}（${processText(RESIZE_PROCESS)}）`,
            [],
          ),
        ]),
      };
    }
    const fitted = nineSliceFit(trimmed, target.frame_width, target.frame_height, target.slice);
    const blocks: ReportBlock[] = [
      conclusionTable([
        {
          item: "块",
          requirement: `第 ${piece.cell + 1} 格 ${formatCell(cell)}`,
          measured: `包围盒 ${boxOf(piece.content)}，实心 ${piece.area} 像素`,
          verdict: piece.crosses ? "注意（越格）" : "通过",
        },
        nineSliceRow(target.slice, [
          {
            ...nineSliceJudgement(trimmed, fitted, target.slice, target.residual_max),
            residual: `${fitted.residual.top} / ${fitted.residual.right} / ${fitted.residual.bottom} / ${fitted.residual.left}`,
          },
        ]),
      ]),
      sliced,
      step(
        "九宫格规整",
        `按 ${target.frame_width} × ${target.frame_height} 与边距规整（${processText(NINE_SLICE_PROCESS)}），比例 ${fitted.scale.toFixed(4)}`,
        [],
      ),
    ];
    return {
      attributes: {
        target_slot: cell.slot,
        production_usage: contentUsage(params.production_usage, [source]),
        frames: 1,
        frame_width: target.frame_width,
        slice_top: top,
        slice_right: right,
        slice_bottom: bottom,
        slice_left: left,
      },
      content: { bytes: encodePng(fitted.image), media_type: "image/png" },
      report: report(blocks),
    };
  });
  return { items };
}

export const assetSheetSliceUi = defineJob({
  type: `${JOB_NAMESPACE}.asset_sheet_slice_ui`,
  title: "组图切分（界面图）",
  description: "从已有组图切出界面图，逐件检查尺寸和九宫格边距，无需再次生图。",
  kind: "PRODUCTION",
  product: "ui_image",
  max_items: SHEET_CELLS_MAX,
  execution: "LEAF",
  inputs: ["sliced_from"],
  errors: ["PIXEL_BUS_USAGE_NOT_ALLOWED", "PIXEL_BUS_SHEET_UNMET"],
  params: AssetSheetSliceUiParams,
  timeout_ms: 120_000,
  queue: "jobs.compute",
  async execute(ctx, params) {
    const source = await ctx.readInput("sliced_from");
    return ctx.compute(sliceUiTask, {
      params,
      source: { ...source, content: Uint8Array.from(source.content) },
    });
  },
});

export const SHEET_JOBS = [assetSheetGenerate, assetSheetSlice, assetSheetSliceUi] as const;
