// 游戏素材类的图片产品与它们的 Job（ADR-0042 §1、§4、§6、§12，M11 阶段 2a）：皮肤图 `skin_image`（车、小人、珠子、
// 场景、图标、特效、序列帧横条）与界面图 `ui_image`（按钮、面板等，带九宫格边距）。游戏美术图可直接文生图，也可选画风与
// 指定参考；界面图仍须画风。画风参考作为 `references` 交给 `images.generate`，提示词前缀与禁止事项并入提示词。
// 多帧时让模型在一张图里按网格画 N 帧（一次买一张），再由 SDK 工序切开、对齐、拼成横条；界面图每帧按交付尺寸与边距做
// 九宫格规整。报告先结论（要求、实测、判定对照），再按生产链路一步一节（ADR-0023 §2）。

import {
  type AttributeDeclaration,
  choice,
  defineComputeTask,
  defineJob,
  defineProduct,
  type GameContext,
  type InputItem,
  itemRef,
  type OrchestrationContext,
  type ProductionOutput,
  REPORT_MEDIA_TYPE,
  type ReportBlock,
  type SourceDeclaration,
  z,
} from "@erp4/sdk";
import {
  type Canvas,
  type CellReading,
  type CleanReadings,
  cellBox,
  cleanAlpha,
  cropImage,
  decodePng,
  encodePng,
  GRID_MAX,
  GRID_STRIP_PROCESS,
  type GridLayout,
  gridLayout,
  gridToStrip,
  joinStrip,
  LANCZOS_PROCESS,
  measureNineSlice,
  NINE_SLICE_PROCESS,
  NINE_SLICE_RESIDUAL_MAX,
  type NineSliceMeasure,
  type NineSliceResult,
  nineSliceFit,
  nineSliceProblems,
  pickGrid,
  RESIZE_PROCESS,
  type RgbaImage,
  readGrid,
  resizeLanczos,
} from "@erp4/sdk/png";
import { JOB_NAMESPACE } from "../../shared/game.ts";
import { IMAGES_GENERATE } from "../art/jobs.ts";
import { type ConclusionRow, conclusionTable, step } from "../art/report-parts.ts";
import { contentUsage, productionUsageParam, stockUsageAttribute } from "../content-usage.ts";
import { skinDelivery, uiDelivery } from "../export/asset-delivery.ts";
import { decodeStyle, type StyleContent, styledPrompt } from "../style/content.ts";
import {
  REFERENCE_ROLE,
  type ReferencePlan,
  readSpecified,
  referencePlan,
  referencesTable,
  SKIN_SPECIFIED,
  type SpecifiedRole,
  specifiedParams,
  specifiedProblems,
  specifiedPrompt,
  UI_ROLE,
} from "../style/specified.ts";
import { workContext } from "../work.ts";
import { skinClassificationAttributes, skinClassificationOf, skinClassificationParams } from "./classification.ts";
import {
  deriveAnchorNames,
  FRAME_SIDE_MAX,
  FRAMES_MAX,
  hasAlpha,
  measureStrip,
  paletteDeliveryCheck,
  SLOT_NAME,
  STATE_NAME,
  UPSCALE_SIDE_MAX,
  validateSkinImage,
  validateUiImage,
} from "./content.ts";
import { HOME_CANVAS, HomeImageGenerateParams, homeImagePrompt, homeReferencePrompt } from "./home.ts";
import {
  ANCHORS_MAX,
  AnchorsParam,
  anchorNames,
  anchorProblems,
  anchorsStep,
  frameAnchors,
  KeyParam,
  keyPrompt,
  layerStrip,
  splitStep,
} from "./layered.ts";
import { SKIN_SLOT_SPEC, UI_SLOT_SPEC } from "./slot-spec.ts";
import { frameProblem, imageTarget } from "./target.ts";

export * from "./content.ts";

/** 生图画布：`images.generate` 的三档（ADR-0042 §4 按它们挑网格）。 */
export const CANVASES: readonly Canvas[] = [
  { width: 1024, height: 1024 },
  { width: 1536, height: 1024 },
  { width: 1024, height: 1536 },
];
const sizeOf = (canvas: Canvas) => `${canvas.width}x${canvas.height}`;

/** 透明底时每边留白占帧的比例（缩放与留白，可调令牌）。 */
export const STRIP_PADDING = 0.06;
/** `images.generate` 的提示词上限。 */
const PROMPT_MAX = 4000;
/** 衍生参考每个角色最多几件。 */
const DERIVED_MAX = 8;
/** 九宫格每条边距的上限（像素）。 */
const SLICE_MAX = 1024;

// ---- 产品 --------------------------------------------------------------------------------------------------------

const px = { unit: "px" } as const;
const stripAttributes = (keyFrames: boolean, sideMax = FRAME_SIDE_MAX): AttributeDeclaration[] => [
  {
    name: "target_slot",
    title: "目标槽",
    type: "STRING",
    constraints: { min_length: 1, max_length: 80 },
    required: true,
    source: "GIVEN",
    key: true,
    description: "游戏槽表里的槽名；正式册位按合同核对该键，分类文字不参与判定",
  },
  {
    name: "frames",
    title: "帧数",
    type: "INTEGER",
    constraints: { min: 1, max: FRAMES_MAX },
    required: true,
    source: "GIVEN",
    key: keyFrames,
    description: "横条自左向右的等宽帧数（1 = 单图），取自槽的规格",
  },
  {
    name: "frame_width",
    title: "帧宽",
    type: "INTEGER",
    constraints: { min: 1, max: sideMax },
    required: true,
    source: "GIVEN",
    ...px,
    description: "取自槽的规格；入库时核对宽 = 帧宽 × 帧数",
  },
  {
    name: "width",
    title: "宽",
    type: "INTEGER",
    constraints: { min: 1, max: sideMax },
    required: true,
    source: "MEASURED",
    key: true,
    ...px,
    description: "整条横条的宽",
  },
  {
    name: "height",
    title: "高",
    type: "INTEGER",
    constraints: { min: 1, max: sideMax },
    required: true,
    source: "MEASURED",
    key: true,
    ...px,
  },
  {
    name: "alpha",
    title: "透明",
    type: "BOOLEAN",
    required: true,
    source: "MEASURED",
    description: "有不完全不透明的像素",
  },
  {
    name: "channel",
    title: "状态通道",
    type: "STRING",
    constraints: { min_length: 1, max_length: 32 },
    required: false,
    source: "GIVEN",
    description: "游戏里按哪个姿态通道选帧（皮肤登记的 channel）",
  },
  {
    name: "states",
    title: "状态名",
    type: "LIST",
    item_type: "STRING",
    constraints: { min_items: 1, max_items: FRAMES_MAX, min_length: 1, max_length: 32 },
    required: false,
    source: "GIVEN",
    description: "按帧顺序一帧一个；工作台按它给帧标注",
  },
];

/** 皮肤图的分层、锚点与零件套（M11 阶段 2a+）。 */
const layeredAttributes: AttributeDeclaration[] = [
  {
    name: "layers",
    title: "层",
    type: "LIST",
    item_type: "STRING",
    constraints: { min_items: 1, max_items: 4, min_length: 1, max_length: 32 },
    required: false,
    source: "GIVEN",
    description: "各层自上而下按行叠放（高 = 帧高 × 层数）；shade 乘颜色、highlight 滤色、detail 原色",
  },
  {
    name: "anchors",
    title: "锚点",
    type: "LIST",
    item_type: "STRING",
    constraints: { min_items: 1, max_items: ANCHORS_MAX, min_length: 5, max_length: 80 },
    required: false,
    source: "GIVEN",
    description: "名字@x,y，帧的归一化坐标（0–1，原点左上），如门的铰链、数字位置",
  },
  {
    name: "anchor_names",
    title: "锚点名",
    type: "LIST",
    item_type: "STRING",
    constraints: { min_items: 1, max_items: ANCHORS_MAX, min_length: 1, max_length: 80 },
    required: false,
    source: "PRODUCED",
    description: "锚点的名字，按锚点顺序；产件 Job 与 anchors 一起写入，槽规格按它核对锚点（只读）",
  },
  {
    name: "assembly",
    title: "零件套",
    type: "STRING",
    constraints: { min_length: 1, max_length: 80 },
    required: false,
    source: "GIVEN",
    description: "同一套零件（如一辆车的车身与左右门）共用的套名，由同一次生成一起画出",
  },
];

/** 放大的产件属性（ADR-0042 §6）：有它的件可以超过 `FRAME_SIDE_MAX`；只读，由生成 Job 写入。 */
const upscaleAttributes: AttributeDeclaration[] = [
  {
    name: "upscaled_from",
    title: "放大自",
    type: "STRING",
    constraints: { min_length: 3, max_length: 20 },
    required: false,
    source: "PRODUCED",
    description: "放大前的尺寸（宽x高）；有它说明这件是放大出来的，可以超过 2048",
  },
  {
    name: "upscale_process",
    title: "放大工序",
    type: "STRING",
    constraints: { min_length: 1, max_length: 40 },
    required: false,
    source: "PRODUCED",
    description: "放大用的工序与版本（如 resize_lanczos v1）",
  },
];

const sliceAttribute = (name: string, title: string): AttributeDeclaration => ({
  name,
  title,
  type: "INTEGER",
  constraints: { min: 0, max: SLICE_MAX },
  required: true,
  source: "GIVEN",
  ...px,
  description: "九宫格边距，取自槽的规格",
});

// 游戏美术图可省略画风。组图切出的块通过 sliced_from 追溯组图的画风。
const sourcesOf = (derivedRole: string, derivedTitle: string, product: string): SourceDeclaration[] =>
  [
    { role: "style", title: "画风", product: "style", required: false },
    { role: "sliced_from", title: "切自组图", product: "asset_sheet", required: false },
    // 衍生参考是指定参考（`reference`）：生成时直接绑定的件经参考通道交给生图（ADR-0042 §6）。
    {
      role: derivedRole,
      title: derivedTitle,
      product,
      required: false,
      many: { min: 1, max: DERIVED_MAX },
      reference: true,
    },
    {
      role: "derived_from_reference",
      title: "衍生自参考图",
      product: "reference_image",
      required: false,
      many: { min: 1, max: DERIVED_MAX },
      reference: true,
    },
  ].map((source) => ({ ...source, production_only: true }));

const FRAMES_MEDIA = { count: "frames", labels: "states" } as const;
const SKIN_FRAMES_MEDIA = { ...FRAMES_MEDIA, layers: "layers", anchors: "anchors" } as const;

const renderAttributes: readonly AttributeDeclaration[] = [
  { name: "render_id", title: "渲染记录", type: "STRING", source: "PRODUCED", required: false },
  { name: "render_image_id", title: "渲染环境", type: "STRING", source: "PRODUCED", required: false },
];
export const skinImage = defineProduct({
  id: "skin_image",
  title: "游戏美术图",
  description:
    "游戏中的美术图片，如首页插画、车、小人、珠子、场景、图标、特效与序列帧横条；PNG，单图或等宽帧的横条；可按分类与主题整理",
  importable: true,
  attributes: [
    stockUsageAttribute,
    ...stripAttributes(true, UPSCALE_SIDE_MAX).map((a) => (a.name === "alpha" ? { ...a, key: true } : a)),
    ...skinClassificationAttributes,
    ...layeredAttributes,
    ...upscaleAttributes,
    ...renderAttributes,
  ],
  title_attribute: "target_slot",
  summary_attributes: ["production_usage", "frames", "width", "height", "alpha"],
  media: { content: ["image/png"], report: [REPORT_MEDIA_TYPE], frames: SKIN_FRAMES_MEDIA },
  slot_attribute: "target_slot",
  slot_spec: SKIN_SLOT_SPEC,
  delivery: skinDelivery,
  delivery_check: paletteDeliveryCheck,
  sources: [
    ...sourcesOf("derived_from_skin", "衍生自游戏美术图", "skin_image"),
    {
      role: "model",
      title: "三维模型",
      product: "model_asset",
      required: false,
      required_on_restore: true,
      production_only: true,
    },
  ],
  validate_content: validateSkinImage,
  measure_content: measureStrip,
  derive_produced: deriveAnchorNames,
  appearance: { icon: "STAR", color: "LIME" },
});

export const uiImage = defineProduct({
  id: "ui_image",
  title: "界面图",
  importable: true,
  description: "按钮、面板、标签底、适龄提示图标等界面图；PNG，带九宫格边距，可有状态帧横条",
  attributes: [
    stockUsageAttribute,
    ...stripAttributes(true),
    ...renderAttributes,
    sliceAttribute("slice_top", "上边距"),
    sliceAttribute("slice_right", "右边距"),
    sliceAttribute("slice_bottom", "下边距"),
    sliceAttribute("slice_left", "左边距"),
  ],
  title_attribute: "target_slot",
  summary_attributes: ["production_usage", "width", "height", "frames"],
  media: {
    content: ["image/png"],
    report: [REPORT_MEDIA_TYPE],
    frames: FRAMES_MEDIA,
    nine_slice: { top: "slice_top", right: "slice_right", bottom: "slice_bottom", left: "slice_left" },
  },
  slot_attribute: "target_slot",
  slot_spec: UI_SLOT_SPEC,
  delivery: uiDelivery,
  sources: [
    ...sourcesOf("derived_from_ui", "衍生自界面图", "ui_image"),
    {
      role: "model",
      title: "三维模型",
      product: "model_asset",
      required: false,
      required_on_restore: true,
      production_only: true,
    },
  ],
  validate_content: validateUiImage,
  measure_content: measureStrip,
  appearance: { icon: "BUILD", color: "ORANGE" },
});

// ---- 参数 --------------------------------------------------------------------------------------------------------

const frameSide = (title: string) =>
  z.int().min(8).max(FRAME_SIDE_MAX).meta({ title, description: "交付尺寸（像素）" });

const common = {
  production_usage: productionUsageParam,
  prompt: z.string().min(1).max(1000).meta({ title: "画面", description: "画什么（英文更稳）" }),
  style: itemRef("style").meta({ title: "画风", description: "带着画风的参考图生图，前缀与禁止事项并入提示词" }),
  frames: z
    .int()
    .min(1)
    .max(FRAMES_MAX)
    .default(1)
    .meta({ title: "帧数", description: "1 = 单图；多帧时在一张图里按网格画，再切开拼成横条" }),
  frame_width: frameSide("帧宽"),
  frame_height: frameSide("帧高"),
  grid: z
    .strictObject({
      columns: z.int().min(1).max(GRID_MAX).meta({ title: "列" }),
      rows: z.int().min(1).max(GRID_MAX).meta({ title: "行" }),
    })
    .optional()
    .meta({
      title: "生成网格",
      description: "留空时按帧数和宽高比自动安排。手动设置时，行列数必须容纳所有帧。",
      "x-parameter-role": "TUNING",
    }),
  frame_notes: z
    .array(z.string().min(1).max(80))
    .min(1)
    .max(FRAMES_MAX)
    .optional()
    .meta({ title: "逐帧说明", description: "按帧顺序一帧一句（如 left foot forward），写进提示词" }),
  channel: z
    .string()
    .regex(STATE_NAME)
    .optional()
    .meta({ title: "状态通道", description: "游戏里按哪个姿态通道选帧；写进件的属性" }),
  states: z
    .array(z.string().regex(STATE_NAME))
    .min(1)
    .max(FRAMES_MAX)
    .optional()
    .meta({ title: "状态名", description: "按帧顺序一帧一个（如 normal、pressed、disabled）；写进提示词与件的属性" }),
  alpha: z.boolean().default(true).meta({ title: "透明底", description: "透明底取内容对齐留白；不透明则铺满裁切" }),
  quality: choice({ low: "低（最便宜）", medium: "中", high: "高" }).default("medium").meta({ title: "生图质量" }),
};

interface CommonParams {
  readonly frames: number;
  readonly frame_width: number;
  readonly frame_height: number;
  /** 声明放大（只有皮肤图生成有）：交付边长可超过 `FRAME_SIDE_MAX`，到 `UPSCALE_SIDE_MAX`。 */
  readonly upscale?: boolean | undefined;
  readonly grid?: { readonly columns: number; readonly rows: number } | undefined;
  readonly frame_notes?: readonly string[] | undefined;
  readonly states?: readonly string[] | undefined;
}

function commonProblems(p: CommonParams): { path: string; message: string }[] {
  const problems: { path: string; message: string }[] = [];
  const limit = p.upscale === true ? UPSCALE_SIDE_MAX : FRAME_SIDE_MAX;
  if (p.frames * p.frame_width > limit)
    problems.push({ path: "frame_width", message: `横条宽 ${p.frames} × ${p.frame_width} 超过 ${limit}` });
  if (p.frame_height > limit)
    problems.push({
      path: "frame_height",
      message: `帧高 ${p.frame_height} 超过 ${limit}（超过 ${FRAME_SIDE_MAX} 要声明 upscale）`,
    });
  if (p.grid !== undefined && p.grid.columns * p.grid.rows < p.frames)
    problems.push({ path: "grid", message: `网格 ${p.grid.columns} × ${p.grid.rows} 放不下 ${p.frames} 帧` });
  for (const [path, list] of [
    ["states", p.states],
    ["frame_notes", p.frame_notes],
  ] as const)
    if (list !== undefined && list.length !== p.frames)
      problems.push({ path, message: `${list.length} 个，帧数是 ${p.frames}` });
  if (p.states !== undefined && new Set(p.states).size !== p.states.length)
    problems.push({ path: "states", message: "状态名有重复" });
  return problems;
}

/** 皮肤图生成另有：键色模式、锚点与零件套名（M11 阶段 2a+）。 */
export const layeredParams = {
  key: KeyParam.optional().meta({ ...KeyParam.meta(), "x-parameter-role": "TUNING" }),
  anchors: AnchorsParam.optional().meta({ ...AnchorsParam.meta(), "x-parameter-role": "TUNING" }),
  assembly: z
    .string()
    .regex(SLOT_NAME)
    .optional()
    .meta({ title: "零件套", description: "同一套零件的名称，如 bus。", "x-parameter-role": "TUNING" }),
};

const UI_SPECIFIED: readonly SpecifiedRole[] = [REFERENCE_ROLE, UI_ROLE];

const largeFrameSide = (title: string) =>
  z.int().min(8).max(UPSCALE_SIDE_MAX).meta({ title, description: "交付尺寸（像素）；超过 2048 要声明放大" });

/** 透明底内容在帧里的锚点；皮肤图默认 `bottom`（游戏对象的脚底基线），图标类给 `center`。 */
export const FitAnchorChoice = choice({ bottom: "底边居中（脚底）", center: "水平垂直居中（图标）" });
export const FitAnchorParam = FitAnchorChoice.default("bottom").meta({
  title: "内容对齐",
  description: "底边居中适合角色和车辆，水平垂直居中适合图标。",
  "x-parameter-role": "TUNING",
});

export const SkinImageGenerateParams = z
  .strictObject({
    ...common,
    target_slot: imageTarget("skin_image").meta({
      title: "目标槽",
      description: "填写图片用途。首页标题和画框使用专用烘焙。",
    }),
    style: itemRef("style")
      .optional()
      .meta({ title: "画风", description: "可不选；给了就带着画风的参考图生图，前缀与禁止事项并入提示词" }),
    ...skinClassificationParams,
    frame_width: largeFrameSide("帧宽"),
    frame_height: largeFrameSide("帧高"),
    upscale: z.boolean().default(false).meta({
      title: "放大到交付尺寸",
      description: "仅适用于不透明单帧背景。开启后可放大至交付尺寸，最长边上限为 4096 像素，并记录放大来源。",
    }),
    fit_anchor: FitAnchorParam,
    ...layeredParams,
    ...specifiedParams(SKIN_SPECIFIED),
  })
  .superRefine((p, issue) => {
    const problem = frameProblem(p.target_slot, "skin_image", p.frames);
    if (problem) issue.addIssue({ code: "custom", path: ["frames"], message: problem });
    if (p.upscale) {
      if (p.alpha)
        issue.addIssue({ code: "custom", path: ["upscale"], message: "只放大不透明的背景（alpha = false）" });
      if (p.frames !== 1) issue.addIssue({ code: "custom", path: ["upscale"], message: "只放大单帧" });
      if (p.key !== undefined || p.anchors !== undefined)
        issue.addIssue({ code: "custom", path: ["upscale"], message: "放大不与键色分层、锚点同用" });
    }
    for (const { path, message } of [...commonProblems(p), ...specifiedProblems(p, SKIN_SPECIFIED)])
      issue.addIssue({ code: "custom", path: [path], message });
    for (const message of anchorProblems(p.anchors)) issue.addIssue({ code: "custom", path: ["anchors"], message });
  });

const sliceSide = (title: string) => z.int().min(0).max(SLICE_MAX).meta({ title });
/** 规整前边带残差的上限令牌（不给就用 SDK 的默认）。 */
export const residualMax = z.number().min(0).max(255).default(NINE_SLICE_RESIDUAL_MAX).meta({
  title: "边带质量容差",
  description: "允许的边带颜色偏差（0–255），超过则拒绝生成结果。",
  "x-parameter-role": "TUNING",
});

/** 一帧的九宫格判定：量源图圆角与描边，给建议边距；残差超限、边距小于圆角都列为问题。 */
export function nineSliceJudgement(
  source: RgbaImage,
  fitted: NineSliceResult,
  slice: { top: number; right: number; bottom: number; left: number },
  limit: number,
): { measure: NineSliceMeasure; problems: string[] } {
  const measure = measureNineSlice(source, fitted.scale);
  return { measure, problems: nineSliceProblems(fitted, measure, slice, limit) };
}

/** 结论里的九宫格一行：要求边距、实测残差与圆角、建议边距，问题全部写进实测栏。 */
export function nineSliceRow(
  slice: { top: number; right: number; bottom: number; left: number },
  judged: readonly { measure: NineSliceMeasure; problems: string[]; residual: string }[],
): ConclusionRow {
  const problems = judged.flatMap((j, i) => j.problems.map((m) => (judged.length > 1 ? `第 ${i + 1} 帧：${m}` : m)));
  const { suggested: s, corners } = (judged[0] as { measure: NineSliceMeasure }).measure;
  return {
    item: "九宫格边距",
    requirement: `上 ${slice.top} 右 ${slice.right} 下 ${slice.bottom} 左 ${slice.left}`,
    measured: [
      `规整前边带残差 ${judged.map((j) => j.residual).join("；")}`,
      `量得圆角半径 ${corners.join(" / ")}（左上 / 右上 / 右下 / 左下），建议边距 上 ${s.top} 右 ${s.right} 下 ${s.bottom} 左 ${s.left}`,
      ...problems,
    ].join("；"),
    verdict: problems.length === 0 ? "通过" : "不通过",
  };
}
export const UiImageGenerateParams = z
  .strictObject({
    ...common,
    target_slot: imageTarget("ui_image").meta({
      title: "目标槽",
      description: "填写图片用途。首页标题和画框使用专用烘焙。",
    }),
    ...specifiedParams(UI_SPECIFIED),
    slice: z
      .strictObject({
        top: sliceSide("上"),
        right: sliceSide("右"),
        bottom: sliceSide("下"),
        left: sliceSide("左"),
      })
      .meta({ title: "九宫格边距", description: "交付尺寸下的像素；四角不拉伸，边带单向拉伸，中心双向拉伸" }),
    residual_max: residualMax,
  })
  .superRefine((p, issue) => {
    for (const { path, message } of [...commonProblems(p), ...specifiedProblems(p, UI_SPECIFIED)])
      issue.addIssue({ code: "custom", path: [path], message });
    if (p.slice.left + p.slice.right >= p.frame_width)
      issue.addIssue({ code: "custom", path: ["slice"], message: "左右边距之和要小于帧宽" });
    if (p.slice.top + p.slice.bottom >= p.frame_height)
      issue.addIssue({ code: "custom", path: ["slice"], message: "上下边距之和要小于帧高" });
  });

// ---- 生成 --------------------------------------------------------------------------------------------------------

/** 网格：指定了就在三档画布里挑格的宽高比最贴近帧的那档，否则连行列一起挑（ADR-0042 §4）。 */
export function layoutFor(p: CommonParams): GridLayout {
  const aspect = p.frame_width / p.frame_height;
  if (p.grid === undefined) return pickGrid(p.frames, aspect, CANVASES);
  const { columns, rows } = p.grid;
  const off = (layout: GridLayout) => Math.abs(Math.log(layout.cell.width / layout.cell.height / aspect));
  return CANVASES.map((canvas) => gridLayout(columns, rows, canvas)).reduce((best, next) =>
    off(next) < off(best) - 1e-12 ? next : best,
  );
}

/**
 * 交给模型的画面：单帧就是画面本身（透明底时要求居中、不画地面）；多帧写清网格、阅读顺序、空格、每格一帧且不触边、
 * 同一角色同一大小同一地面线，再逐帧列出说明。
 */
export function gridPrompt(
  subject: string,
  layout: GridLayout,
  frames: number,
  alpha: boolean,
  notes: readonly string[] | undefined,
): string {
  const background = alpha ? "Fully transparent background, no ground shadow, no frame or border." : "";
  if (frames === 1)
    return [subject, alpha ? `Single subject centred with margin around it. ${background}` : ""]
      .filter((part) => part !== "")
      .join("\n");
  const cells = layout.columns * layout.rows;
  const lines = [
    `A sheet of ${frames} frames of: ${subject}`,
    `Layout: a grid of ${layout.columns} columns × ${layout.rows} rows of equal cells filling the whole image; frames go left to right, then top to bottom.`,
    ...(cells > frames ? [`Leave the last ${cells - frames} cell(s) completely empty.`] : []),
    "Each cell holds exactly one complete frame, centred and not touching the cell edges; the same subject at the same size, viewpoint and ground line in every cell. No grid lines, borders, labels or numbers.",
    ...(background === "" ? [] : [background]),
    ...(notes ?? []).map((note, i) => `Frame ${i + 1}: ${note}`),
  ];
  return lines.join("\n");
}

/** 有指定参考时，在画面前说明前几张参考的作用。 */
export const withSpecified = (count: number, body: string, purpose = specifiedPrompt) =>
  count === 0 ? body : `${purpose(count)}\n${body}`;

export interface Styled {
  readonly item: InputItem;
  readonly content: StyleContent;
  readonly references: readonly InputItem[];
}

type GenerateContext = OrchestrationContext<unknown>;

/** 读画风原件与它的参考图（随附输入 `style.references`，按定版顺序）。 */
export async function readStyle(ctx: GenerateContext): Promise<Styled> {
  const item = await ctx.readInput("style");
  const references: InputItem[] = [];
  for (let i = 0; ; i += 1) {
    const reference = await ctx.readOptionalInput("style.references", i);
    if (reference === null) break;
    references.push(reference);
  }
  return { item, content: decodeStyle(item.content), references };
}

const IMAGE_KEY = "image";
const ImagesResult = z.strictObject({ evidence_id: z.string(), model: z.string() });

export interface Bought {
  readonly references: ReferencePlan;
  readonly evidence_id: string;
  readonly model: string;
  /** 透明底时是清过 alpha 雾的图（原图在证据里）；不透明时是原图。 */
  readonly image: RgbaImage;
  /** 透明底时的清理读数；不透明时为 null。 */
  readonly clean: CleanReadings | null;
}

/** 买一张网格图（一个 `images.generate` 子 Job）；买不到即失败（结果未知时报买图中止）。 */
export async function buyGrid(
  ctx: GenerateContext,
  prompt: string,
  layout: GridLayout,
  p: { readonly alpha: boolean; readonly quality: string },
  plan: ReferencePlan,
): Promise<GridPurchase> {
  if (prompt.length > PROMPT_MAX)
    return ctx.fail("PIXEL_BUS_PROMPT_TOO_LONG", `提示词 ${prompt.length} 字，上限 ${PROMPT_MAX}`);
  const { images: references } = plan;
  await ctx.submitChild(
    IMAGE_KEY,
    IMAGES_GENERATE,
    {
      prompt,
      size: sizeOf(layout.canvas),
      quality: p.quality,
      background: p.alpha ? "transparent" : "opaque",
      ...(references.length === 0 ? {} : { references: references.map((r) => ({ sha256: r.sha256 })) }),
    },
    { required: false },
  );
  const child = (await ctx.awaitChildren([IMAGE_KEY])).children[IMAGE_KEY];
  if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${IMAGE_KEY}`);
  if (child.state !== "SUCCEEDED")
    return ctx.fail(
      ["COST_UNKNOWN", "IMAGE_PURCHASE_HALTED"].includes(child.code)
        ? "IMAGE_PURCHASE_HALTED"
        : "PIXEL_BUS_NO_CANDIDATE",
      `生图失败（${child.code}）`,
    );
  const bought = ImagesResult.parse(child.result);
  const bytes = (await ctx.readEvidence(bought.evidence_id)).content;
  return { ...bought, references: plan, bytes };
}

export interface GridPurchase {
  readonly bytes: Uint8Array;
  readonly references: ReferencePlan;
  readonly evidence_id: string;
  readonly model: string;
}
/** 解码、检查画布和清理透明度都在最后的计算任务内执行。 */
export function prepareBought(raw: GridPurchase, layout: GridLayout, alpha: boolean): Bought {
  const image = decodePng(raw.bytes);
  if (image.width !== layout.canvas.width || image.height !== layout.canvas.height)
    throw Error(`images.generate returned ${image.width}×${image.height} for ${sizeOf(layout.canvas)}`);
  const cleaned = alpha ? cleanAlpha(image) : null;
  const { bytes: _bytes, ...metadata } = raw;
  return { ...metadata, image: cleaned?.image ?? image, clean: cleaned?.readings ?? null };
}
export type ReportStyle = { readonly item: Pick<InputItem, "item_id" | "attributes"> };
export function reportStyle(styled: Styled | null): ReportStyle | null {
  return styled === null ? null : { item: { item_id: styled.item.item_id, attributes: styled.item.attributes } };
}
/** 该有内容的格是空的：不落件（重买由用户决定）。 */
export function failOnEmpty(
  ctx: Pick<GenerateContext, "fail">,
  cells: readonly CellReading[],
  frames: number,
  layout: GridLayout,
): void {
  const empty = cells.slice(0, frames).filter((c) => c.content === null);
  if (empty.length > 0)
    ctx.fail(
      "PIXEL_BUS_GRID_UNMET",
      `网格 ${layout.columns} × ${layout.rows} 的第 ${empty.map((c) => c.index + 1).join("、")} 格是空的（要 ${frames} 帧）`,
    );
}

// ---- 报告 --------------------------------------------------------------------------------------------------------

export const report = (blocks: readonly ReportBlock[]) => ({
  bytes: new TextEncoder().encode(JSON.stringify({ blocks })),
  media_type: REPORT_MEDIA_TYPE,
});
export const processText = (p: { id: string; version: number }) => `${p.id} v${p.version}`;
export const boxText = (c: CellReading) =>
  c.content === null ? "空" : `${c.content.width} × ${c.content.height}（@${c.content.x},${c.content.y}）`;
const gridText = (layout: GridLayout) =>
  `${layout.columns} × ${layout.rows}（画布 ${layout.canvas.width} × ${layout.canvas.height}，每格 ${layout.cell.width} × ${layout.cell.height}）`;
const frameName = (states: readonly string[] | undefined, i: number) =>
  states === undefined ? `第 ${i + 1} 帧` : `第 ${i + 1} 帧（${states[i]}）`;

export function conclusionRows(
  p: CommonParams & { readonly alpha: boolean },
  strip: RgbaImage,
  layout: GridLayout,
  cells: readonly CellReading[],
): ConclusionRow[] {
  const filled = cells.slice(0, p.frames).filter((c) => c.content !== null).length;
  const transparent = hasAlpha(strip);
  return [
    { item: "帧数", requirement: `${p.frames} 帧`, measured: `${filled} 格有内容`, verdict: "通过" },
    {
      item: "帧尺寸",
      requirement: `${p.frame_width} × ${p.frame_height}`,
      measured: `横条 ${strip.width} × ${strip.height}`,
      verdict: strip.width === p.frame_width * p.frames && strip.height === p.frame_height ? "通过" : "不通过",
    },
    {
      item: "透明",
      requirement: p.alpha ? "透明底" : "不透明",
      measured: transparent ? "有透明像素" : "全不透明",
      verdict: transparent === p.alpha ? "通过" : "不符",
    },
    { item: "网格", requirement: "—", measured: gridText(layout), verdict: "—" },
  ];
}

export function generateStep(
  prompt: string,
  bought: Bought,
  styled: ReportStyle | null,
  layout: GridLayout,
  quality: string,
): ReportBlock {
  const styleSummary = styled === null ? "未指定画风" : `画风「${styled.item.attributes.label}」`;
  return step("生成", `模型 ${bought.model}，${styleSummary}，网格 ${layout.columns} × ${layout.rows}`, [
    { kind: "LIST", title: "生效提示词", entries: [prompt] },
    {
      kind: "TABLE",
      title: "生图",
      columns: [
        { key: "field", label: "项" },
        { key: "value", label: "值" },
      ],
      rows: [
        { field: "模型", value: bought.model },
        { field: "画布", value: sizeOf(layout.canvas) },
        { field: "网格布局", value: gridText(layout) },
        { field: "质量", value: quality },
        ...(bought.clean === null
          ? []
          : [
              {
                field: "透明清理",
                value: `清雾 ${bought.clean.haze_cleared} 像素，抬成不透明 ${bought.clean.lifted} 像素（cleanAlpha，同组图切分）`,
              },
            ]),
        ...(styled === null
          ? []
          : [
              {
                field: "画风",
                value: `${styled.item.attributes.name}（${styled.item.attributes.label}）${styled.item.item_id}`,
              },
            ]),
      ],
    },
    ...referencesTable(bought.references),
    {
      kind: "IMAGES",
      title: "出图",
      images: [{ label: "网格图", source: { kind: "EVIDENCE", evidence_id: bought.evidence_id } }],
    },
  ]);
}

function cellsTable(cells: readonly CellReading[], frames: number, states: readonly string[] | undefined): ReportBlock {
  return {
    kind: "TABLE",
    title: "各格",
    columns: [
      { key: "cell", label: "格" },
      { key: "use", label: "用途" },
      { key: "box", label: "内容框" },
      { key: "edge", label: "触边" },
    ],
    rows: cells.map((c) => ({
      cell: c.index + 1,
      use: c.index < frames ? frameName(states, c.index) : c.content === null ? "空格" : "多画的格（不用）",
      box: boxText(c),
      edge: c.touches_edge ? "是（可能跨格或被切）" : "否",
    })),
  };
}

// ---- Job ---------------------------------------------------------------------------------------------------------

// 两种创作入口共用同一产品、来源、错误和单次购图合同。
const skinProduction = {
  kind: "PRODUCTION",
  product: "skin_image",
  max_items: 1,
  execution: "ORCHESTRATED",
  inputs: ["style", ...SKIN_SPECIFIED.map((r) => r.role)],
  child_types: [IMAGES_GENERATE],
  paid: true,
  errors: [
    "PIXEL_BUS_USAGE_NOT_ALLOWED",
    "PIXEL_BUS_NO_CANDIDATE",
    "PIXEL_BUS_GRID_UNMET",
    "PIXEL_BUS_PROMPT_TOO_LONG",
    "PIXEL_BUS_REFERENCE_UNUSABLE",
  ],
  timeout_ms: 600_000,
} as const;

export const skinImageGenerate = defineJob({
  type: `${JOB_NAMESPACE}.skin_image_generate`,
  title: "AI 游戏美术图生成",
  description: "按描述生成游戏美术图，可选画风和参考素材。支持单图或多帧，按交付尺寸对齐并保存。",
  ...skinProduction,
  params: SkinImageGenerateParams,
  examples: [
    {
      title: "单帧美术图",
      params: { prompt: "俯视浅蓝色软胶小巴，透明背景", target_slot: "study.bus", frame_width: 128, frame_height: 128 },
    },
  ],
  run: (ctx, params) => generateSkinImage(ctx, params),
});

export const homeImageGenerate = defineJob({
  type: `${JOB_NAMESPACE}.home_image_generate`,
  title: "AI 首页插画生成",
  description: `按主题创作完整首页插画，支持指定画中内容与场景创意。输出 ${HOME_CANVAS.width}×${HOME_CANVAS.height} 竖屏游戏美术图。`,
  ...skinProduction,
  params: HomeImageGenerateParams,
  examples: [{ title: "首页场景", params: { theme: "雪松林中的木屋车站" } }],
  async run(ctx, params) {
    // 模板生成的画面不经过用户手写 prompt 的 1000 字限制；最终完整请求仍由 buyGrid 守住 4000 字。
    return generateSkinImage(
      ctx,
      {
        ...params,
        prompt: homeImagePrompt(params),
        usage: "首页插画",
        frames: 1,
        frame_width: HOME_CANVAS.width,
        frame_height: HOME_CANVAS.height,
        alpha: false,
        upscale: false,
        fit_anchor: "bottom",
      },
      homeReferencePrompt,
      gridLayout(1, 1, HOME_CANVAS),
    );
  },
});

/** 同游戏的单次游戏美术图生产；调用方提供画面与参考用途，不再嵌套生产 Job。 */
async function generateSkinImage(
  ctx: GenerateContext,
  params: z.output<typeof SkinImageGenerateParams>,
  referencePrompt: (count: number) => string = specifiedPrompt,
  nativeLayout?: GridLayout,
) {
  const styled = params.style === undefined ? null : await readStyle(ctx);
  const specified = await readSpecified(ctx, params, SKIN_SPECIFIED);
  params = {
    ...params,
    production_usage: contentUsage(params.production_usage, [
      ...specified,
      ...(styled === null ? [] : [styled.item, ...styled.references]),
    ]),
  };
  const plan = referencePlan(specified, styled?.references ?? []);
  const layout = nativeLayout ?? layoutFor(params);
  const subject = params.key === undefined ? params.prompt : `${params.prompt}. ${keyPrompt(params.key)}`;
  const prompt = styledPrompt(
    styled?.content ?? null,
    withSpecified(
      plan.specifiedCount,
      gridPrompt(subject, layout, params.frames, params.alpha, params.frame_notes ?? params.states),
      referencePrompt,
    ),
  );
  const bought = await buyGrid(ctx, prompt, layout, params, plan);
  return async (compute: GameContext<unknown>["compute"]) =>
    await compute(skinImageTask, {
      params,
      prompt,
      layout,
      purchase: { ...bought, bytes: Uint8Array.from(bought.bytes) },
      styled: reportStyle(styled),
    });
}

type SkinWorkInput = {
  params: z.output<typeof SkinImageGenerateParams>;
  prompt: string;
  layout: GridLayout;
  purchase: GridPurchase;
  styled: ReportStyle | null;
};
export const skinImageTask = defineComputeTask<SkinWorkInput, ProductionOutput>({
  id: JOB_NAMESPACE + ".skin_image_process",
  file: import.meta.url,
  export: "skinImageWork",
  transfer: ({ purchase }) => [purchase.bytes.buffer as ArrayBuffer],
});
export function skinImageWork({ params, prompt, layout, purchase, styled }: SkinWorkInput): ProductionOutput {
  const ctx = workContext;
  const bought = prepareBought(purchase, layout, params.alpha);
  const result = gridToStrip(bought.image, layout, {
    frames: params.frames,
    frame_width: params.frame_width,
    frame_height: params.frame_height,
    alpha: params.alpha,
    padding: STRIP_PADDING,
    anchor: params.fit_anchor,
    ...(params.upscale ? { resample: resizeLanczos } : {}),
  });
  failOnEmpty(ctx, result.cells, params.frames, layout);
  const { strip } = result;
  const upscaledFrom =
    params.upscale && result.crop !== undefined ? `${result.crop.width}x${result.crop.height}` : null;
  const layered = params.key === undefined ? null : layerStrip(strip, params.key);
  const anchors =
    params.anchors === undefined ? null : frameAnchors(strip, params.frame_width, params.frame_height, params.anchors);
  const blocks: ReportBlock[] = [
    conclusionTable([
      ...conclusionRows(params, strip, layout, result.cells),
      ...(layered === null ? [] : [layeredRow(layered.layers, layered.readings.key_share)]),
    ]),
    generateStep(prompt, bought, styled, layout, params.quality),
    step(
      "网格转横条",
      `切 ${layout.columns * layout.rows} 格，取前 ${params.frames} 格拼成 ${strip.width} × ${strip.height} 的横条${
        result.extra.length === 0 ? "" : `；多画了 ${result.extra.length} 格`
      }`,
      [cellsTable(result.cells, params.frames, params.states)],
    ),
    step(
      "规整（缩放与留白）",
      params.alpha
        ? `各帧按内容框共同缩放 ${result.scale.toFixed(3)}，${params.fit_anchor === "center" ? "水平垂直居中" : "底边居中"}，留白 ${STRIP_PADDING * 100}%`
        : `各格按帧宽高比居中裁切后铺满，缩放 ${result.scale.toFixed(3)}`,
      [
        {
          kind: "TABLE",
          title: "工序",
          columns: [
            { key: "field", label: "项" },
            { key: "value", label: "值" },
          ],
          rows: [
            { field: "工序", value: `${processText(GRID_STRIP_PROCESS)}、${processText(RESIZE_PROCESS)}` },
            { field: "对齐", value: params.alpha ? "内容框底边居中（脚底基线）" : "居中裁切铺满" },
            { field: "比例", value: result.scale.toFixed(4) },
            { field: "留白", value: params.alpha ? `每边 ${STRIP_PADDING * 100}%` : "—" },
          ],
        },
      ],
    ),
    ...(upscaledFrom === null
      ? []
      : [
          step(
            "放大",
            `裁切框 ${upscaledFrom.replace("x", " × ")} 按 ${processText(LANCZOS_PROCESS)} 放大到 ${params.frame_width} × ${params.frame_height}`,
            [],
          ),
        ]),
    ...(layered === null || params.key === undefined ? [] : [splitStep(params.key, layered.readings)]),
    ...(anchors === null || params.anchors === undefined ? [] : [anchorsStep(params.anchors, anchors)]),
  ];
  return {
    items: [
      {
        attributes: {
          ...givenAttributes(params),
          production_usage: params.production_usage,
          ...skinClassificationOf(params),
          ...(upscaledFrom === null
            ? {}
            : { upscaled_from: upscaledFrom, upscale_process: processText(LANCZOS_PROCESS) }),
          ...(layered === null ? {} : { layers: [...layered.layers] }),
          ...(anchors === null ? {} : { anchors, anchor_names: anchorNames(anchors) }),
          ...(params.assembly === undefined ? {} : { assembly: params.assembly }),
        },
        content: {
          bytes: encodePng({ ...(layered?.image ?? strip), max_dimension: UPSCALE_SIDE_MAX }),
          media_type: "image/png",
        },
        report: report(blocks),
      },
    ],
  };
}

/** 结论里的分层一行（键色占比只记录，不判定）。 */
export const layeredRow = (layers: readonly string[], keyShare: number): ConclusionRow => ({
  item: "分层",
  requirement: layers.join(" / "),
  measured: `键色像素 ${(keyShare * 100).toFixed(1)}%`,
  verdict: keyShare > 0 ? "通过" : "不通过",
});

/** 件的 `GIVEN` 属性（宽、高、透明由服务端量）。 */
function givenAttributes(p: CommonParams & { readonly target_slot: string; readonly channel?: string | undefined }) {
  return {
    target_slot: p.target_slot,
    frames: p.frames,
    frame_width: p.frame_width,
    ...(p.channel === undefined ? {} : { channel: p.channel }),
    ...(p.states === undefined ? {} : { states: [...p.states] }),
  };
}

/**
 * 界面图提示词：九宫格友好（边平直、粗细一致，中心平整，不写字），状态名逐帧写进去。不写「装饰放在四角」：模型会把它
 * 当成要加装饰（真实出图在素净的托盘四角加了彩色装饰）。要求正投影、对边平行：带透视的梯形两条侧边对不上四角。
 */
export const uiSubject = (prompt: string) =>
  `${prompt}. Made for 9-slice stretching: flat orthographic view with no perspective, opposite edges parallel, straight edges of constant thickness and a plain, even centre; add nothing that is not described above; no text.`;

export const uiImageGenerate = defineJob({
  type: `${JOB_NAMESPACE}.ui_image_generate`,
  title: "AI 界面图生成",
  description: "按画风生成按钮、面板等界面图，按交付尺寸和九宫格边距处理，支持多种状态。",
  kind: "PRODUCTION",
  product: "ui_image",
  max_items: 1,
  execution: "ORCHESTRATED",
  inputs: ["style", ...UI_SPECIFIED.map((r) => r.role)],
  child_types: [IMAGES_GENERATE],
  paid: true,
  errors: [
    "PIXEL_BUS_USAGE_NOT_ALLOWED",
    "PIXEL_BUS_NO_CANDIDATE",
    "PIXEL_BUS_GRID_UNMET",
    "PIXEL_BUS_PROMPT_TOO_LONG",
    "PIXEL_BUS_REFERENCE_UNUSABLE",
  ],
  params: UiImageGenerateParams,
  examples: [
    {
      title: "按钮两种状态（需选择画风）",
      params: {
        target_slot: "ui.button",
        prompt: "无字圆角按钮",
        style: "示例画风件",
        frames: 2,
        states: ["normal", "pressed"],
        frame_width: 96,
        frame_height: 48,
        slice: { top: 12, right: 12, bottom: 12, left: 12 },
      },
    },
  ],
  timeout_ms: 600_000,
  async run(ctx, params) {
    const styled = await readStyle(ctx);
    const specified = await readSpecified(ctx, params, UI_SPECIFIED);
    params = {
      ...params,
      production_usage: contentUsage(params.production_usage, [styled.item, ...styled.references, ...specified]),
    };
    const plan = referencePlan(specified, styled.references);
    const layout = layoutFor(params);
    const notes = params.frame_notes ?? params.states?.map((state) => `the "${state}" state`);
    const prompt = styledPrompt(
      styled.content,
      withSpecified(
        plan.specifiedCount,
        gridPrompt(uiSubject(params.prompt), layout, params.frames, params.alpha, notes),
      ),
    );
    const bought = await buyGrid(ctx, prompt, layout, params, plan);
    return async (compute: GameContext<unknown>["compute"]) =>
      compute(uiImageTask, {
        params,
        prompt,
        layout,
        purchase: { ...bought, bytes: Uint8Array.from(bought.bytes) },
        styled: reportStyle(styled),
      });
  },
});

type UiWorkInput = {
  params: z.output<typeof UiImageGenerateParams>;
  prompt: string;
  layout: GridLayout;
  purchase: GridPurchase;
  styled: ReportStyle | null;
};
export const uiImageTask = defineComputeTask<UiWorkInput, ProductionOutput>({
  id: JOB_NAMESPACE + ".ui_image_process",
  file: import.meta.url,
  export: "uiImageWork",
  transfer: ({ purchase }) => [purchase.bytes.buffer as ArrayBuffer],
});
export function uiImageWork({ params, prompt, layout, purchase, styled }: UiWorkInput): ProductionOutput {
  const ctx = workContext;
  const bought = prepareBought(purchase, layout, params.alpha);
  const cells = readGrid(bought.image, layout);
  failOnEmpty(ctx, cells, params.frames, layout);
  const sources = cells.slice(0, params.frames).map((c) => {
    const box = cellBox(layout, c.index);
    return params.alpha && c.content !== null
      ? cropImage(bought.image, { ...c.content, x: box.x + c.content.x, y: box.y + c.content.y })
      : cropImage(bought.image, box);
  });
  const fitted: NineSliceResult[] = sources.map((source) =>
    nineSliceFit(source, params.frame_width, params.frame_height, params.slice),
  );
  const judged = fitted.map((f, i) => ({
    ...nineSliceJudgement(sources[i] as RgbaImage, f, params.slice, params.residual_max),
    residual: `${f.residual.top} / ${f.residual.right} / ${f.residual.bottom} / ${f.residual.left}`,
  }));
  const strip = joinStrip(fitted.map((f) => f.image));
  const { top, right, bottom, left } = params.slice;
  const blocks: ReportBlock[] = [
    conclusionTable([
      ...conclusionRows(params, strip, layout, cells),
      nineSliceRow(params.slice, judged),
      ...(params.states === undefined
        ? []
        : [
            {
              item: "状态帧",
              requirement: params.states.join("、"),
              measured: `${params.frames} 帧`,
              verdict: "通过",
            },
          ]),
    ]),
    generateStep(prompt, bought, styled, layout, params.quality),
    step(
      "九宫格规整",
      `${params.frames} 帧各按 ${params.frame_width} × ${params.frame_height} 与边距规整（${processText(NINE_SLICE_PROCESS)}）`,
      [
        cellsTable(cells, params.frames, params.states),
        {
          kind: "TABLE",
          title: "各帧规整",
          columns: [
            { key: "frame", label: "帧" },
            { key: "scale", label: "比例" },
            { key: "residual", label: "规整前边带残差（上 / 右 / 下 / 左）" },
            { key: "suggested", label: "建议边距（上 / 右 / 下 / 左）" },
          ],
          rows: fitted.map((f, i) => ({
            frame: frameName(params.states, i),
            scale: f.scale.toFixed(4),
            residual: judged[i]?.residual,
            suggested: `${judged[i]?.measure.suggested.top} / ${judged[i]?.measure.suggested.right} / ${judged[i]?.measure.suggested.bottom} / ${judged[i]?.measure.suggested.left}`,
          })),
        },
      ],
    ),
    ...(params.frames === 1
      ? []
      : [
          step("横条", `${params.frames} 帧自左向右拼成 ${strip.width} × ${strip.height}`, [
            {
              kind: "LIST",
              title: "帧顺序",
              entries: Array.from({ length: params.frames }, (_, i) => frameName(params.states, i)),
            },
          ]),
        ]),
  ];
  return {
    items: [
      {
        attributes: {
          ...givenAttributes(params),
          production_usage: params.production_usage,
          slice_top: top,
          slice_right: right,
          slice_bottom: bottom,
          slice_left: left,
        },
        content: { bytes: encodePng(strip), media_type: "image/png" },
        report: report(blocks),
      },
    ],
  };
}

export const SKIN_PRODUCTS = [skinImage, uiImage] as const;
export const SKIN_JOBS = [skinImageGenerate, homeImageGenerate, uiImageGenerate] as const;
